import { generateKeyPairSync } from "node:crypto";
import { deepEqual, throws } from "node:assert/strict";
import test from "node:test";
import { bumpVersion, chooseRelease, expiredPackageKeys, readManifest, signManifest } from "./format.mjs";

test("published manifest controls SemVer, and the same run only retries notification", () => {
  deepEqual(["patch", "minor", "major"].map(bump => bumpVersion("1.2.3", bump)), ["1.2.4", "1.3.0", "2.0.0"]);
  const run = { id: "23", number: 12, commit: "a".repeat(40) };
  deepEqual(chooseRelease(null, run, "patch"), { action: "publish", version: "0.1.7" });
  const latest = { version: "0.1.7", runId: run.id, runNumber: run.number, commit: run.commit };
  deepEqual(chooseRelease(latest, run, "major"), { action: "notify", version: "0.1.7" });
  deepEqual(chooseRelease(latest, { ...run, id: "22", number: 11 }, "patch"), { action: "skip", version: "0.1.7" });
  deepEqual(chooseRelease(latest, { ...run, id: "24", number: 13 }, "minor"), { action: "publish", version: "0.2.0" });
});

test("the release manifest signature covers package digest, location and version", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const der = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const payload = {
    schema: 1, version: "0.1.7", runId: "23", runNumber: 12, commit: "a".repeat(40),
    directory: "desktop-v2/packages/0.1.7/23-1-aaaaaaaaaaaaaaaa/",
    installer: { fileName: "Life-WPF-0.1.7-x64-setup.exe", size: 1, sha256: "C".repeat(64) },
    feed: { Assets: [{
      Type: "Full", PackageId: "LifeWpf", Version: "0.1.7", FileName: "LifeWpf-0.1.7-stable-full.nupkg",
      Size: 2, SHA256: "D".repeat(64),
    }] },
    history: [],
  };
  const envelope = signManifest(payload, privateKey.export({ type: "pkcs8", format: "pem" }), der);
  deepEqual(readManifest(envelope, der), payload);
  const modified = JSON.parse(envelope);
  payload.feed.Assets[0].SHA256 = "A".repeat(64);
  modified.payload = Buffer.from(JSON.stringify(payload)).toString("base64");
  throws(() => readManifest(Buffer.from(JSON.stringify(modified)), der), /signature/);
});

test("retention keeps published history and preserves every file in a recent staging directory", () => {
  const now = Date.now();
  const old = new Date(now - 31 * 24 * 60 * 60 * 1000);
  const current = { directory: "current/", history: ["previous/"] };
  const objects = [
    { Key: "current/app", LastModified: old },
    { Key: "previous/app", LastModified: old },
    { Key: "recent/app", LastModified: old },
    { Key: "recent/checksum", LastModified: new Date(now) },
    { Key: "abandoned/app", LastModified: old },
  ];
  deepEqual(expiredPackageKeys(objects, current, now), ["abandoned/app"]);
});
