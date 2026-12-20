import { deepEqual, equal, match, rejects } from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { manifestKey, origin, signManifest } from "./format.mjs";

test("notify keeps the published installer link on 404 and can announce the same run again", async t => {
  const temp = await mkdtemp(join(tmpdir(), "life-notify-"));
  const { env, argv } = process;
  t.after(async () => {
    process.env = env;
    process.argv = argv;
    await rm(temp, { recursive: true, force: true });
  });
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const key = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const version = "3.0.1", runId = "23", commit = "a".repeat(40);
  const directory = `desktop-v2/packages/${version}/${runId}-1-aaaaaaaaaaaaaaaa/`;
  const fileName = `Life-WPF-${version}-x64-setup.exe`;
  const bytes = signManifest({
    schema: 1, version, runId, runNumber: 12, commit, directory, history: [],
    installer: { fileName, size: 1, sha256: "C".repeat(64) },
    feed: { Assets: [{ Type: "Full", PackageId: "LifeWpf", Version: version,
      FileName: `LifeWpf-${version}-stable-full.nupkg`, Size: 2, SHA256: "D".repeat(64) }] },
  }, privateKey.export({ type: "pkcs8", format: "pem" }), key);
  const webhook = "https://example.test/api/releases/notify";
  const secret = "fixture-secret-of-adequate-length";
  const summary = join(temp, "summary.md");
  process.env = {
    ...env, GITHUB_RUN_ID: runId, GITHUB_RUN_NUMBER: "12", GITHUB_RUN_ATTEMPT: "1", GITHUB_SHA: commit,
    GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: temp, DESKTOP_RELEASE_PUBLIC_KEY: key,
    CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture",
    RELEASE_WEBHOOK_URL: webhook, RELEASE_WEBHOOK_SECRET: secret,
  };
  process.argv = [process.execPath, "release.mjs", "notify"];
  t.mock.method(S3Client.prototype, "send", async command => {
    equal(command instanceof GetObjectCommand, true);
    equal(command.input.Key, manifestKey);
    return { Body: Readable.from([bytes]), ContentLength: bytes.length, ETag: "fixture" };
  });
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.origin === origin && url.pathname === "/" + manifestKey) return new Response(bytes);
    equal(url.href, webhook);
    equal(options.method, "POST");
    equal(options.redirect, "error");
    deepEqual(JSON.parse(options.body), { version, runId });
    const timestamp = options.headers["x-life-release-timestamp"];
    equal(options.headers["x-life-release-signature"],
      createHmac("sha256", secret).update(`${timestamp}.${options.body}`).digest("hex"));
    return ++attempts === 1 ? Response.json({ error: "encrypted_only" }, { status: 404 })
      : Response.json({ status: "sent", version });
  });
  await rejects(import("./release.mjs?first"), /HTTP 404.*POST \/api\/releases\/notify/);
  equal(attempts, 1);
  equal(await readFile(summary, "utf8"), `Published [Life for Windows ${version}](${origin}/${directory}${fileName}).\n`);
  process.env.GITHUB_RUN_ATTEMPT = "2";
  await import("./release.mjs?retry");
  equal(attempts, 2);
  match(await readFile(summary, "utf8"), /notification confirmed/);
});
