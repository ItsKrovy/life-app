import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listReleases, nextVersion, setSourceVersion } from "./release-utils.mjs";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = process.env.GITHUB_REPOSITORY;
const releases = await listReleases(repository, process.env.GH_TOKEN);
const base = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8")).version;
const version = nextVersion(releases, base, process.env.INPUT_VERSION_NAME?.trim());
setSourceVersion(directory, version);
fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
fs.writeFileSync(path.join(directory, "dist/release-plan.json"), JSON.stringify({ version, tag: `desktop-v${version}`, repository, commit: process.env.GITHUB_SHA }));
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ntag=desktop-v${version}\n`);
console.log(`Building Life ${version} (desktop-v${version}).`);
