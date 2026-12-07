import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const origin = "https://download.glpzghoo.space";
export const manifestKey = "desktop-v2/latest.json";
export const baseline = "0.1.6";
export const versionPattern = /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/;
export const packageDirectoryPattern = /^desktop-v2\/packages\/\d+\.\d+\.\d+\/\d+-\d+-[0-9a-f]{16}\/$/;
export const noCache = "no-store, max-age=0, must-revalidate";

export function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function bumpVersion(version, bump) {
  const part = ["major", "minor", "patch"].indexOf(bump);
  if (!versionPattern.test(version) || part < 0) throw new Error("Invalid release version or bump.");
  const next = version.split(".").map((value, index) =>
    index < part ? Number(value) : index === part ? Number(value) + 1 : 0,
  ).join(".");
  if (!versionPattern.test(next)) throw new Error("Release version exceeds the supported component size.");
  return next;
}

export function chooseRelease(latest, run, bump, requestedVersion = "") {
  if (requestedVersion && !versionPattern.test(requestedVersion)) {
    throw new Error("Enter an exact stable release version.");
  }
  if (latest?.runId === run.id) {
    if (latest.commit !== run.commit) throw new Error("The published run belongs to a different commit.");
    if (requestedVersion && requestedVersion !== latest.version) {
      throw new Error("The run already published a different version.");
    }
    return { action: "notify", version: latest.version };
  }
  if (latest && latest.runNumber >= run.number) return { action: "skip", version: latest.version };
  if (requestedVersion) {
    if (compareVersions(requestedVersion, latest?.version ?? baseline) <= 0) {
      throw new Error("The requested version must advance the current release.");
    }
    return { action: "publish", version: requestedVersion };
  }
  return { action: "publish", version: bumpVersion(latest?.version ?? baseline, bump) };
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex").toUpperCase();
}

function releaseKey(publicKey) {
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 3072)
    throw new Error("The desktop release public key must be RSA with at least 3072 bits.");
  return key;
}

export function signManifest(payload, privateKey, publicKey) {
  const key = createPrivateKey(privateKey);
  if (!createPublicKey(key).export({ format: "der", type: "spki" }).equals(
    releaseKey(publicKey).export({ format: "der", type: "spki" }),
  )) throw new Error("The release signing key does not match the embedded public key.");
  const bytes = Buffer.from(JSON.stringify(payload));
  return Buffer.from(JSON.stringify({
    payload: bytes.toString("base64"),
    signature: sign("sha256", bytes, key).toString("base64"),
  }));
}

export function readManifest(bytes, publicKey) {
  if (bytes.length > 64 * 1024) throw new Error("Release manifest exceeds 64 KiB.");
  const envelope = JSON.parse(bytes.toString());
  const payload = Buffer.from(envelope.payload, "base64");
  if (!verify("sha256", payload, releaseKey(publicKey), Buffer.from(envelope.signature, "base64")))
    throw new Error("Release manifest signature is invalid.");
  const release = JSON.parse(payload.toString());
  const { version, runId, runNumber, commit, directory, installer, feed, history } = release;
  if (release.schema !== 1 || typeof version !== "string" || !versionPattern.test(version) ||
      typeof runId !== "string" || !/^\d+$/.test(runId) || !Number.isSafeInteger(runNumber) || runNumber < 1 ||
      typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit) ||
      typeof directory !== "string" || !packageDirectoryPattern.test(directory) ||
      !directory.startsWith(`desktop-v2/packages/${version}/${runId}-`) ||
      installer?.fileName !== `Life-WPF-${version}-x64-setup.exe` ||
      !Number.isSafeInteger(installer.size) || installer.size <= 0 || !/^[A-F0-9]{64}$/.test(installer.sha256) ||
      !Array.isArray(feed?.Assets) || feed.Assets.length !== 1 ||
      !Array.isArray(history) || history.length > 4 || !history.every(path => {
        if (typeof path !== "string" || !packageDirectoryPattern.test(path)) return false;
        return compareVersions(path.split("/")[2], version) < 0;
      })) {
    throw new Error("Invalid desktop release manifest.");
  }
  validateAsset(feed.Assets[0], version);
  return release;
}

export function validateAsset(asset, version) {
  if (asset?.Type !== "Full" || asset.PackageId !== "LifeWpf" || asset.Version !== version ||
      asset.FileName !== `LifeWpf-${version}-stable-full.nupkg` || !/^[A-F0-9]{64}$/.test(asset.SHA256) ||
      !Number.isSafeInteger(asset.Size) || asset.Size <= 0) throw new Error("Invalid Velopack full package metadata.");
}
