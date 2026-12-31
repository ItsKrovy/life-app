import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function verifyInstaller(bytes, signatureEncoded, publicKeyEncoded) {
  const pubLines = Buffer.from(publicKeyEncoded, "base64").toString("utf8").trim().split("\n");
  const sigLines = Buffer.from(signatureEncoded.trim(), "base64").toString("utf8").trim().split("\n");
  if (pubLines.length !== 2 || sigLines.length !== 4 || !sigLines[2].startsWith("trusted comment: ")) throw new Error("Invalid updater signature format.");
  const pub = Buffer.from(pubLines[1], "base64"), sig = Buffer.from(sigLines[1], "base64");
  const algorithm = sig.subarray(0, 2).toString();
  if (pub.length !== 42 || pub.subarray(0, 2).toString() !== "Ed" || sig.length !== 74 || !["ED", "Ed"].includes(algorithm) || !pub.subarray(2, 10).equals(sig.subarray(2, 10))) throw new Error("Installer was signed with a different updater key.");
  const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pub.subarray(10)]), format: "der", type: "spki" });
  const message = algorithm === "ED" ? crypto.createHash("blake2b512").update(bytes).digest() : bytes;
  const comment = Buffer.concat([sig.subarray(10), Buffer.from(sigLines[2].slice("trusted comment: ".length))]);
  if (!crypto.verify(null, message, key, sig.subarray(10)) || !crypto.verify(null, comment, key, Buffer.from(sigLines[3], "base64"))) throw new Error("Installer signature does not match the binary or trusted comment.");
}

export function parseVersion(value) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw new Error("Use a stable version such as 1.0.1.");
  const parts = value.split(".").map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) throw new Error("Version number is too large.");
  return parts;
}
export function compareVersions(left, right) {
  const a = parseVersion(left), b = parseVersion(right);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}
export function nextVersion(releases, base, override = "") {
  parseVersion(base);
  const versions = releases.filter((release) => !release.draft && !release.prerelease && release.published_at)
    .map((release) => release.tag_name?.startsWith("desktop-v") ? release.tag_name.slice(9) : "")
    .filter((version) => { try { parseVersion(version); return true; } catch { return false; } });
  versions.sort(compareVersions);
  const latest = versions.at(-1);
  if (override) {
    parseVersion(override);
    if (compareVersions(override, base) < 0 || (latest && compareVersions(override, latest) <= 0)) throw new Error("Manual version must be at least the source version and greater than the latest published desktop release.");
    return override;
  }
  if (!latest || compareVersions(base, latest) > 0) return base;
  const parts = parseVersion(latest); parts[2] += 1;
  return parts.join(".");
}

export function setSourceVersion(directory, version) {
  parseVersion(version);
  for (const name of ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"]) {
    const file = path.join(directory, name);
    const document = JSON.parse(fs.readFileSync(file, "utf8"));
    document.version = version;
    if (document.packages?.[""]) document.packages[""].version = version;
    fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
  }
  const cargo = path.join(directory, "src-tauri/Cargo.toml");
  fs.writeFileSync(cargo, fs.readFileSync(cargo, "utf8").replace(/(\[package\][\s\S]*?\nversion = )"[^"]+"/, `$1"${version}"`));
  const lock = path.join(directory, "src-tauri/Cargo.lock");
  fs.writeFileSync(lock, fs.readFileSync(lock, "utf8").replace(/(\[\[package\]\]\nname = "life-desktop"\nversion = )"[^"]+"/, `$1"${version}"`));
}

export async function github(repository, pathname, { token, method = "GET", body, headers = {}, upload = false } = {}) {
  if (!token) throw new Error("GitHub token is missing.");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("Invalid GitHub repository.");
  const response = await fetch(`${upload ? "https://uploads.github.com" : "https://api.github.com"}/repos/${repository}${pathname}`, {
    method,
    headers: { "Authorization": `Bearer ${token}`, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "life-desktop-release", ...(body && !upload ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? (upload ? body : JSON.stringify(body)) : undefined,
    signal: AbortSignal.timeout(upload ? 180_000 : 30_000),
  });
  if (!response.ok) throw new Error(`GitHub ${method} ${pathname.split("?")[0]} failed (${response.status}).`);
  return response.status === 204 ? null : response.json();
}

export async function listReleases(repository, token) {
  const releases = [];
  for (let page = 1; ; page++) {
    const batch = await github(repository, `/releases?per_page=100&page=${page}`, { token });
    releases.push(...batch);
    if (batch.length < 100) return releases;
  }
}

const lifeRepository = "its-adiya/life-app";
const originalRepository = "adiyakhuu67/life-app";
const previousRepository = "ItsKrovy/life-app";
const lifeRepositories = [lifeRepository, previousRepository, originalRepository];
const isLifeRepository = repository => lifeRepositories.some(name => name.toLowerCase() === repository.toLowerCase());

// A renamed GitHub path can be reused. Check every installed discovery path
// before creating or modifying a draft, including the URL in latest.json.
export async function verifyUpdateRepositories(repository, lookup) {
  if (!isLifeRepository(repository)) return;
  for (const name of lifeRepositories) {
    const info = await lookup(name);
    if (info.id !== 1367627290 || info.full_name.toLowerCase() !== lifeRepository) {
      throw new Error(`Unexpected GitHub repository for ${name}. Check updater redirects before publishing.`);
    }
  }
}

export function manifest(version, repository, installerAssetId, signature, date = new Date().toISOString()) {
  parseVersion(version);
  if (!signature.trim() || !Number.isSafeInteger(installerAssetId) || installerAssetId < 1) throw new Error("Signed installer and valid asset ID are required.");
  // Older clients require the original repository path before downloading.
  const downloadRepository = isLifeRepository(repository) ? originalRepository : repository;
  return { version, notes: `Life ${version} for Windows.`, pub_date: date,
    platforms: { "windows-x86_64": { signature: signature.trim(), url: `https://api.github.com/repos/${downloadRepository}/releases/assets/${installerAssetId}` } } };
}
