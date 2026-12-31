import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { github, listReleases, manifest, parseVersion, verifyInstaller, verifyUpdateRepositories } from "./release-utils.mjs";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plan = JSON.parse(fs.readFileSync(path.join(directory, "dist/release-plan.json"), "utf8"));
parseVersion(plan.version);
if (plan.repository !== process.env.GITHUB_REPOSITORY || plan.commit !== process.env.GITHUB_SHA || !/^[a-f0-9]{40}$/.test(plan.commit)) throw new Error("Release plan does not match this workflow run.");
const bundle = path.join(directory, "src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis");
const installers = fs.readdirSync(bundle).filter((name) => name.endsWith(".exe"));
if (installers.length !== 1 || !installers[0].includes(`_${plan.version}_`)) throw new Error("Expected one Windows installer matching the planned version.");
const installer = installers[0];
const signature = fs.readFileSync(path.join(bundle, `${installer}.sig`), "utf8").trim();
if (!signature) throw new Error("Installer signature is missing.");
const installerBytes = fs.readFileSync(path.join(bundle, installer));
const config = JSON.parse(fs.readFileSync(path.join(directory, "src-tauri/tauri.conf.json"), "utf8"));
verifyInstaller(installerBytes, signature, config.plugins.updater.pubkey);
const options = { token: process.env.GH_TOKEN };
await verifyUpdateRepositories(plan.repository, name => github(name, "", options));
const releases = await listReleases(plan.repository, options.token);
let release = releases.find((release) => release.tag_name === plan.tag);
if (release && !release.draft) throw new Error("A published release with this version already exists. It will not be overwritten.");
const body = plan.version === "3.0.0"
  ? fs.readFileSync(path.join(directory, "../docs/life-v3.0.0-release-notes.md"), "utf8").replace(/\nDraft for publication[^\n]*\n/, "\n")
  : `Life ${plan.version} for Windows\n\nInstall the setup .exe, then connect notifications with your MOBILE_SECRET. Life stays in the system tray when you close its window. Private desktop updates use a GitHub token with Contents: read access; add it once in Desktop settings.\n\nHeater notifications follow the saved timer schedule and do not measure actual power. Save your work before installing updates.`;
if (!release) release = await github(plan.repository, "/releases", { ...options, method: "POST", body: { tag_name: plan.tag, target_commitish: plan.commit, name: `Life for Windows ${plan.version}`, body, draft: true, prerelease: false } });
else {
  // A failed draft can be retried without advancing the published version.
  const tag = await github(plan.repository, `/git/ref/tags/${encodeURIComponent(plan.tag)}`, options);
  let taggedCommit = tag.object;
  if (taggedCommit.type === "tag") taggedCommit = (await github(plan.repository, `/git/tags/${taggedCommit.sha}`, options)).object;
  if (taggedCommit.sha !== plan.commit) await github(plan.repository, `/git/refs/tags/${encodeURIComponent(plan.tag)}`, { ...options, method: "PATCH", body: { sha: plan.commit, force: true } });
  for (const asset of release.assets) await github(plan.repository, `/releases/assets/${asset.id}`, { ...options, method: "DELETE" });
}
async function upload(name, bytes, contentType) {
  return github(plan.repository, `/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { ...options, upload: true, method: "POST", body: bytes, headers: { "Content-Type": contentType } });
}
const asset = await upload(installer, installerBytes, "application/octet-stream");
await upload(`${installer}.sig`, Buffer.from(signature), "text/plain");
const updateManifest = manifest(plan.version, plan.repository, asset.id, signature);
await upload("latest.json", Buffer.from(`${JSON.stringify(updateManifest, null, 2)}\n`), "application/json");
const published = await github(plan.repository, `/releases/${release.id}`, { ...options, method: "PATCH", body: { name: `Life for Windows ${plan.version}`, body, draft: false, make_latest: "false" } });
fs.writeFileSync(path.join(directory, "dist/latest.json"), `${JSON.stringify(updateManifest, null, 2)}\n`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `url=${published.html_url}\n`);
console.log(`Published ${published.html_url}`);
