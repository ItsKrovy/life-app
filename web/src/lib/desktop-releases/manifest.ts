import { createPublicKey, randomUUID, verify } from "node:crypto";

const origin = "https://download.glpzghoo.space";
const manifestPath = "/desktop-v2/latest.json";
const manifestLimit = 64 * 1024;
export const versionPattern = /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/;

interface DesktopRelease {
  version: string;
  runId: string;
  runNumber: number;
  directory: string;
  installer: { fileName: string; size: number };
  package: { fileName: string; size: number };
}

export async function readBounded(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<Buffer> {
  if (!stream) throw new Error("Missing request body.");
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Release body exceeds its size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export function decodeDesktopRelease(bytes: Buffer, publicKey: string): DesktopRelease {
  const envelope = JSON.parse(bytes.toString("utf8"));
  const payload = Buffer.from(envelope.payload, "base64");
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), type: "spki", format: "der" });
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 3072 ||
      !verify("sha256", payload, key, Buffer.from(envelope.signature, "base64"))) {
    throw new Error("Invalid desktop release signature.");
  }
  const { schema, version, runId, runNumber, directory, installer, feed } = JSON.parse(payload.toString("utf8"));
  const asset = feed?.Assets?.[0];
  if (schema !== 1 || typeof version !== "string" || !versionPattern.test(version) ||
      typeof runId !== "string" || !/^\d+$/.test(runId) ||
      !Number.isSafeInteger(runNumber) || runNumber < 1 ||
      typeof directory !== "string" || !/^desktop-v2\/packages\/[^/]+\/\d+-\d+-[0-9a-f]{16}\/$/.test(directory) ||
      !directory.startsWith(`desktop-v2/packages/${version}/${runId}-`) ||
      installer?.fileName !== `Life-WPF-${version}-x64-setup.exe` ||
      !Number.isSafeInteger(installer.size) || installer.size <= 0 ||
      !Array.isArray(feed?.Assets) || feed.Assets.length !== 1 ||
      asset?.PackageId !== "LifeWpf" || asset.Version !== version || asset.Type !== "Full" ||
      asset.FileName !== `LifeWpf-${version}-stable-full.nupkg` ||
      !Number.isSafeInteger(asset.Size) || asset.Size <= 0) {
    throw new Error("Invalid desktop release metadata.");
  }
  return { version, runId, runNumber, directory, installer, package: { fileName: asset.FileName, size: asset.Size } };
}

export function installerUrl(release: DesktopRelease): string {
  return new URL(release.directory + release.installer.fileName, origin).href;
}

export async function fetchDesktopRelease(publicKey: string): Promise<DesktopRelease | null> {
  const url = new URL(manifestPath, origin);
  url.searchParams.set("check", randomUUID());
  const response = await fetch(url, {
    redirect: "error", cache: "no-store", headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`Desktop release feed returned HTTP ${response.status}.`);
  }
  return decodeDesktopRelease(await readBounded(response.body, manifestLimit), publicKey);
}

export async function isDesktopReleaseAvailable(release: DesktopRelease): Promise<boolean> {
  const assets = await Promise.all([release.installer, release.package].map(async asset => {
    const response = await fetch(new URL(release.directory + asset.fileName, origin), {
      method: "HEAD", redirect: "error", signal: AbortSignal.timeout(8_000),
    });
    return response.ok && Number(response.headers.get("content-length")) === asset.size;
  }));
  return assets.every(Boolean);
}
