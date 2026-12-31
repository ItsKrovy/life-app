import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { nextVersion, manifest, setSourceVersion, verifyInstaller, verifyUpdateRepositories } from "./release-utils.mjs";

test("publication verifies the binary with the exact embedded updater key", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const keyId = Buffer.from("12345678");
  const binary = Buffer.from("fixture installer");
  const signature = crypto.sign(null, crypto.createHash("blake2b512").update(binary).digest(), privateKey);
  const trustedComment = "timestamp:1760227200";
  const globalSignature = crypto.sign(null, Buffer.concat([signature, Buffer.from(trustedComment)]), privateKey);
  const publicBytes = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const pub = Buffer.from(`untrusted comment: fixture\n${Buffer.concat([Buffer.from("Ed"), keyId, publicBytes]).toString("base64")}\n`).toString("base64");
  const sig = Buffer.from(`untrusted comment: fixture\n${Buffer.concat([Buffer.from("ED"), keyId, signature]).toString("base64")}\ntrusted comment: ${trustedComment}\n${globalSignature.toString("base64")}\n`).toString("base64");
  assert.doesNotThrow(() => verifyInstaller(binary, sig, pub));
  assert.throws(() => verifyInstaller(Buffer.from("tampered installer"), sig, pub));
  const badComment = Buffer.from(Buffer.from(sig, "base64").toString().replace(trustedComment, "timestamp:0")).toString("base64");
  assert.throws(() => verifyInstaller(binary, badComment, pub));
  const badKey = Buffer.from(`untrusted comment: fixture\n${Buffer.concat([Buffer.from("Ed"), Buffer.from("87654321"), publicBytes]).toString("base64")}\n`).toString("base64");
  assert.throws(() => verifyInstaller(binary, sig, badKey));
});

const release = (tag, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, published_at: "2026-10-12T00:00:00Z", ...extra });
test("first release uses source version; later releases bump desktop patch independently", () => {
  assert.equal(nextVersion([], "1.0.0"), "1.0.0");
  assert.equal(nextVersion([release("android-v9.8.7"), release("desktop-v1.0.9")], "1.0.0"), "1.0.10");
  assert.equal(nextVersion([release("desktop-v1.0.10"), release("desktop-v1.0.9")], "1.0.0"), "1.0.11");
});
test("failed drafts and prereleases do not advance the successful release version", () => {
  assert.equal(nextVersion([release("desktop-v1.0.1", { draft: true, published_at: null }), release("desktop-v1.0.0"), release("desktop-v2.0.0", { prerelease: true })], "1.0.0"), "1.0.1");
});
test("manual versions cannot downgrade or reuse a published version", () => {
  assert.equal(nextVersion([release("desktop-v1.0.9")], "1.0.0", "1.1.0"), "1.1.0");
  for (const version of ["1.0.8", "1.0.9", "1.2.3-beta", "01.0.0", "x;echo bad"]) assert.throws(() => nextVersion([release("desktop-v1.0.9")], "1.0.0", version));
});
test("update manifest points to the authenticated asset API and requires a signature", () => {
  const output = manifest("1.0.1", "adiyakhuu67/life-app", 123, "signed-data", "2026-10-12T00:00:00Z");
  assert.equal(output.platforms["windows-x86_64"].url, "https://api.github.com/repos/adiyakhuu67/life-app/releases/assets/123");
  assert.equal(manifest("3.0.0", "ItsKrovy/life-app", 123, "signed-data").platforms["windows-x86_64"].url,
    output.platforms["windows-x86_64"].url);
  assert.throws(() => manifest("1.0.1", "adiyakhuu67/life-app", 123, ""));
});
test("transferred releases remain downloadable by installed clients without aliasing forks", () => {
  for (const repo of ["its-adiya/life-app", "ITS-ADIYA/life-app", "other/life-app"]) {
    const asset = manifest("3.0.1", repo, 456, "signed-data").platforms["windows-x86_64"];
    const expected = repo === "other/life-app" ? repo : "adiyakhuu67/life-app";
    assert.equal(asset.url, `https://api.github.com/repos/${expected}/releases/assets/456`);
    assert.equal(asset.signature, "signed-data");
  }
});
test("publication requires both installed discovery paths to resolve to the transferred repository", async () => {
  const repository = "its-adiya/life-app";
  const current = { id: 1367627290, full_name: repository };
  const checked = [];
  await verifyUpdateRepositories(repository, async name => {
    checked.push(name);
    return current;
  });
  assert.deepEqual(checked, [repository, "ItsKrovy/life-app", "adiyakhuu67/life-app"]);
  for (const path of checked) {
    for (const wrong of [{ ...current, id: 1 }, { ...current, full_name: "other/life-app" }]) {
      await assert.rejects(verifyUpdateRepositories(repository, async name => name === path ? wrong : current),
        /Unexpected GitHub repository/);
    }
  }
  await assert.rejects(verifyUpdateRepositories(repository, async () => { throw new Error("404"); }), /404/);
  await verifyUpdateRepositories("other/life-app", () => assert.fail("fork must not look up Life redirects"));
});
test("all build version sources and locks agree without changing another package", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "life-release-"));
  try {
    fs.mkdirSync(path.join(directory, "src-tauri"));
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ version: "1.0.0" }));
    fs.writeFileSync(path.join(directory, "package-lock.json"), JSON.stringify({ version: "1.0.0", packages: { "": { version: "1.0.0" }, dependency: { version: "9.0.0" } } }));
    fs.writeFileSync(path.join(directory, "src-tauri/tauri.conf.json"), JSON.stringify({ version: "1.0.0" }));
    fs.writeFileSync(path.join(directory, "src-tauri/Cargo.toml"), '[package]\nname = "life-desktop"\nversion = "1.0.0"\n');
    fs.writeFileSync(path.join(directory, "src-tauri/Cargo.lock"), '[[package]]\nname = "life-desktop"\nversion = "1.0.0"\n\n[[package]]\nname = "other"\nversion = "2.0.0"\n');
    setSourceVersion(directory, "1.0.10");
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "package.json"))).version, "1.0.10");
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "src-tauri/tauri.conf.json"))).version, "1.0.10");
    const lock = JSON.parse(fs.readFileSync(path.join(directory, "package-lock.json")));
    assert.equal(lock.packages[""].version, "1.0.10");
    assert.equal(lock.packages.dependency.version, "9.0.0");
    assert.match(fs.readFileSync(path.join(directory, "src-tauri/Cargo.lock"), "utf8"), /name = "other"\nversion = "2.0.0"/);
  } finally { fs.rmSync(directory, { recursive: true }); }
});
