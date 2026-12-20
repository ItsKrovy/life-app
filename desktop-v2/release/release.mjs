import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { appendFile, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  chooseRelease, manifestKey, noCache, origin, readManifest, sha256, signManifest, validateAsset,
} from "./format.mjs";
import { bucket, createR2Client, readWindowsRelease, required } from "./r2.mjs";
import { runStorage } from "./storage-cli.mjs";

const run = {
  id: required("GITHUB_RUN_ID"),
  number: Number(required("GITHUB_RUN_NUMBER")),
  attempt: required("GITHUB_RUN_ATTEMPT"),
  commit: required("GITHUB_SHA"),
};
if (!/^\d+$/.test(run.id) || !/^\d+$/.test(run.attempt) ||
    !Number.isSafeInteger(run.number) || run.number <= 0 || !/^[a-f0-9]{40}$/.test(run.commit)) {
  throw new Error("Invalid GitHub Actions run identity.");
}

const client = createR2Client();
const publicKey = required("DESKTOP_RELEASE_PUBLIC_KEY");
const planFile = join(required("RUNNER_TEMP"), "life-wpf-release-plan.json");

function currentRelease() {
  return readWindowsRelease(client, publicKey);
}

async function retry(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= 4 || error.permanent) throw error;
      await delay(1000 * 2 ** attempt);
    }
  }
}

async function fetchPublic(key) {
  const url = new URL(key, origin);
  url.searchParams.set("verify", randomUUID());
  const response = await fetch(url, {
    redirect: "error", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Public download returned HTTP ${response.status} for ${key}.`);
  }
  return response;
}

async function verifyPublic(key, size, hash) {
  await retry(async () => {
    const response = await fetchPublic(key);
    const digest = createHash("sha256");
    let seen = 0;
    for await (const chunk of response.body) {
      seen += chunk.length;
      if (seen > size) throw new Error(`Download size exceeds the published size for ${key}.`);
      digest.update(chunk);
    }
    if (seen !== size || digest.digest("hex").toUpperCase() !== hash) {
      throw new Error(`Public download failed SHA-256 verification for ${key}.`);
    }
  });
}

async function uploadAsset(directory, output, fileName, contentType, expected) {
  const body = await readFile(join(output, fileName));
  const hash = sha256(body);
  if (expected.size !== body.length || expected.sha256 !== hash)
    throw new Error(`Local file does not match release metadata: ${fileName}.`);
  const key = directory + fileName;
  // A unique directory per publication makes retries safe even with nondeterministic builds.
  await client.send(new PutObjectCommand({
    Bucket: bucket, Key: key, Body: body, IfNoneMatch: "*", ContentType: contentType, StorageClass: "STANDARD",
    ...(fileName.endsWith(".exe") && { ContentDisposition: `attachment; filename="${fileName}"` }),
    CacheControl: "public, max-age=604800, immutable",
  })).catch(error => {
    // An upload can commit even if its response was lost. Verification decides whether it succeeded.
    if (error.$metadata?.httpStatusCode !== 412) throw error;
  });
  await verifyPublic(key, body.length, hash);
}

async function plan() {
  const current = await currentRelease();
  const next = chooseRelease(current?.release, run, process.env.RELEASE_BUMP || "patch",
    process.env.RELEASE_VERSION_NAME ?? "");
  await writeFile(planFile, JSON.stringify({ ...next, etag: current?.etag ?? null }));
  await appendFile(required("GITHUB_OUTPUT"), `action=${next.action}\nversion=${next.version}\n`);
  console.log(`Desktop release ${next.version}: ${next.action}.`);
}

async function publish(output) {
  const next = JSON.parse(await readFile(planFile, "utf8"));
  const current = await currentRelease();
  if (current?.release.runId === run.id) return;
  if ((current?.etag ?? null) !== next.etag || next.action !== "publish")
    throw new Error("The release manifest changed after planning. Re-run the workflow.");
  const version = next.version;
  const directory = `desktop-v2/packages/${version}/${run.id}-${run.attempt}-${randomBytes(8).toString("hex")}/`;
  const feed = JSON.parse(await readFile(join(output, "releases.stable.json"), "utf8"));
  if (feed.Assets?.length !== 1) throw new Error("Expected exactly one Velopack full package.");
  const asset = feed.Assets[0];
  validateAsset(asset, version);

  const installerName = `Life-WPF-${version}-x64-setup.exe`;
  const checksumName = installerName + ".sha256";
  const checksum = await readFile(join(output, checksumName));
  const installer = { fileName: installerName, size: (await stat(join(output, installerName))).size,
    sha256: checksum.toString("utf8").trim().split(/\s+/)[0] };
  if (!/^[A-F0-9]{64}$/.test(installer.sha256)) throw new Error("Invalid local installer SHA-256 file.");
  const update = { fileName: asset.FileName, size: (await stat(join(output, asset.FileName))).size, sha256: asset.SHA256 };
  if (update.size !== asset.Size) throw new Error("Local update package does not match the Velopack feed.");
  const packages = [
    { ...installer, contentType: "application/vnd.microsoft.portable-executable" },
    { fileName: checksumName, size: checksum.length, sha256: sha256(checksum), contentType: "text/plain; charset=utf-8" },
    { ...update, contentType: "application/octet-stream" },
  ];

  const bytes = signManifest({
    schema: 1, version, runId: run.id, runNumber: run.number, commit: run.commit,
    publishedAt: new Date().toISOString(), directory, installer, feed,
    history: current ? [current.release.directory, ...current.release.history].slice(0, 4) : [],
  }, required("DESKTOP_RELEASE_SIGNING_KEY"), publicKey);
  readManifest(bytes, publicKey);
  await runStorage(client, { uploads: [
    { key: manifestKey, size: bytes.length },
    ...packages.map(file => ({ key: directory + file.fileName, size: file.size })),
  ] });
  for (const file of packages) await uploadAsset(directory, output, file.fileName, file.contentType, file);

  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: manifestKey, Body: bytes, ContentType: "application/json",
      CacheControl: noCache, StorageClass: "STANDARD", ...(next.etag ? { IfMatch: next.etag } : { IfNoneMatch: "*" }),
    }));
  } catch (error) {
    const after = await currentRelease();
    if (!after?.bytes.equals(bytes)) throw error;
  }
  await verifyPublic(manifestKey, bytes.length, sha256(bytes));
}

async function notify() {
  const current = await currentRelease();
  if (!current || current.release.runId !== run.id || current.release.commit !== run.commit)
    throw new Error("The current published release does not belong to this run.");
  const { version, runId, directory, installer } = current.release;
  await verifyPublic(manifestKey, current.bytes.length, sha256(current.bytes));
  const urlForInstaller = new URL(directory + installer.fileName, origin);
  await appendFile(required("GITHUB_STEP_SUMMARY"), `Published [Life for Windows ${version}](${urlForInstaller}).\n`);
  const url = new URL(required("RELEASE_WEBHOOK_URL"));
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/api/releases/notify" ||
      url.search || url.hash) throw new Error("Expected an HTTPS /api/releases/notify URL.");
  const secret = required("RELEASE_WEBHOOK_SECRET");
  if (secret.length < 32) throw new Error("RELEASE_WEBHOOK_SECRET must be at least 32 characters.");
  const body = JSON.stringify({ version, runId });
  await retry(async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json", "x-life-release-timestamp": timestamp,
        "x-life-release-signature": signature },
      body,
    });
    await response.body?.cancel();
    if (!response.ok) {
      const hint = response.status === 404
        ? " Check that the deployed Web profile accepts POST /api/releases/notify, then re-run this workflow run."
        : "";
      const error = new Error(`Release notification returned HTTP ${response.status}.${hint}`);
      error.permanent = response.status < 500 && response.status !== 429;
      throw error;
    }
  });
  console.log(`Published and announced desktop version ${version}.`);
  await appendFile(required("GITHUB_STEP_SUMMARY"), "Desktop release notification confirmed.\n");
}

const [command, output] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "publish" && output) await publish(output);
else if (command === "notify") await notify();
else throw new Error("Expected plan, publish <output>, or notify.");
