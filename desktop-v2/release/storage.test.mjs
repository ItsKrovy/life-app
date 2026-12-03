import { deepEqual, equal, match, rejects, throws } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import test from "node:test";
import { readManifestObject, releaseStore } from "./r2.mjs";
import { androidManifest, manageStorage, readAndroidManifest, storageSummary } from "./storage.mjs";

const now = Date.parse("2026-12-03T00:00:00Z");
const day = 86_400_000;
const old = new Date(now - 50 * day);
const android = (versionCode, hash = "a", versionName = `2.0.${versionCode}`) =>
  ({ versionCode, versionName, sha256: hash.repeat(64) });
const apk = ({ versionCode, versionName, sha256 }) => `android/packages/${versionCode}/${sha256}/Life-${versionName}.apk`;
const activeAndroid = { ...android(6), previous: android(5), size: 12 };
const legacyAndroid = { ...android(6), size: 12 };
const object = (Key, Size = 12, LastModified = old) => ({ Key, Size, LastModified });
const directory = (version, attempt = 1) => `desktop-v2/packages/${version}/23-${attempt}-0123456789abcdef/`;
const installer = version => `Life-WPF-${version}-x64-setup.exe`;
const update = version => `LifeWpf-${version}-stable-full.nupkg`;
const windowsFiles = (version, attempt) => [installer(version), installer(version) + ".sha256", update(version)]
  .map(name => object(directory(version, attempt) + name));
const activeWindows = {
  directory: directory("1.0.6"),
  installer: { fileName: installer("1.0.6"), size: 12 },
  feed: { Assets: [{ FileName: update("1.0.6"), Size: 12 }] },
  history: ["1.0.5", "1.0.4", "1.0.3", "1.0.2"].map(version => directory(version)),
};
const androidFiles = [object(apk(activeAndroid)), object(apk(activeAndroid.previous)), object(androidManifest, 20)];
const snapshot = (release, etag = "original") => ({ release, etag, bytes: Buffer.from(JSON.stringify(release)) });
const policy = { env: {}, now };

function fakeStore(objects, { Windows, Android } = {}) {
  return {
    objects,
    listed: 0,
    reads: [],
    deleted: [],
    async listObjects() {
      this.listed++;
      return [...this.objects];
    },
    async readActive(platform) {
      this.reads.push(platform);
      const release = { Windows, Android }[platform];
      return release ? snapshot(release) : null;
    },
    async deleteObjects(keys) {
      this.deleted.push(...keys);
      this.objects = this.objects.filter(object => !keys.includes(object.Key));
      return { Deleted: keys.map(Key => ({ Key })) };
    },
  };
}

test("weekly maintenance protects both live releases, Windows history and the previous confirmed APK indefinitely", async () => {
  const recovered = object(apk(android(4)));
  const abandoned = object(apk(android(7)));
  const supersededBuild = object(apk(android(6, "b")));
  const staleWindows = windowsFiles("1.0.1");
  const windowsHistory = ["1.0.5", "1.0.4", "1.0.3", "1.0.2"].flatMap(version => windowsFiles(version));
  const partialWindows = [windowsFiles("1.0.7")[0]];
  const objects = [...androidFiles, ...windowsFiles("1.0.6"), ...windowsHistory, ...staleWindows, ...partialWindows,
    recovered, abandoned, supersededBuild, object("desktop-v2/latest.json"), object("unrelated.bin")];
  const store = fakeStore(objects, { Windows: activeWindows, Android: activeAndroid });
  const report = await manageStorage(store, { ...policy, now: now + 1000 * day });
  deepEqual(store.deleted, [...staleWindows, ...partialWindows, recovered, abandoned, supersededBuild].map(o => o.Key));
  equal(report.failure, undefined);
  equal(report.before.Bucket.count, objects.length);
  equal(report.after.Bucket.count, objects.length - 7);
  equal(report.before.Bucket.bytes - report.after.Bucket.bytes, 7 * 12);
  equal(report.after.Windows.count, 16);
  equal(report.after.Android.count, 3);
  equal(report.after.Other.count, 1);
  equal(store.listed, 1);
  const repeat = await manageStorage(store, { ...policy, now: now + 2000 * day });
  equal(repeat.deleted.length, 0);
  match(storageSummary(report), /Android protected releases: 2\.0\.6, 2\.0\.5/);
});

test("configurable grace protects an entire Windows attempt until its newest recognized object ages out", async () => {
  const files = windowsFiles("1.0.6", 2);
  files[1].LastModified = new Date(now - 10 * day);
  const objects = [...windowsFiles("1.0.6"), ...files];
  const store = fakeStore(objects, { Windows: activeWindows });
  equal((await manageStorage(store, { ...policy, env: { R2_RELEASE_GRACE_DAYS: "10" } })).deleted.length, 0);
  equal((await manageStorage(store, { ...policy, env: { R2_RELEASE_GRACE_DAYS: "9" } })).deleted.length, 3);
});

test("older potential predecessors of a legacy Android manifest are kept until a proven predecessor is recorded", async () => {
  const earlier = [object(apk(android(2))), object(apk(android(5, "b")))];
  const abandoned = object(apk(android(7)));
  const store = fakeStore([...androidFiles, ...earlier, abandoned], { Android: legacyAndroid });
  const report = await manageStorage(store, policy);
  deepEqual(store.deleted, [abandoned.Key]);
  equal(report.plans[1].legacyGroups, 3);
});

test("cleanup ignores unexpected paths and safely keeps objects with unknown age", async () => {
  const unexpected = [
    apk(android(7)) + "\n", apk(android(7)) + "/child", apk(android(7)).replace("/7/", "/07/"),
    apk(android(7)).replace("/7/", "/2100000001/"), apk(android(7)).replace("Life-2", "Life-02"),
    apk(android(7)).replace("packages", "manual"), androidManifest,
    directory("1.0.8") + installer("1.0.9"), directory("1.0.8") + "releases.stable.json",
    directory("1.0.8").replace("0123456789abcdef", "bad") + update("1.0.8"),
  ].filter(key => key !== androidManifest).map(key => object(key));
  const store = fakeStore([...androidFiles, ...windowsFiles("1.0.6"), ...unexpected,
    object(apk(android(7)), 12, new Date(NaN))], { Android: activeAndroid, Windows: activeWindows });
  const report = await manageStorage(store, policy);
  equal(report.before.Bucket.count, store.objects.length);
  equal(report.deleted.length, 0);
});

test("missing or invalid manifests and incomplete live installs leave that platform alone", async () => {
  const store = fakeStore([...androidFiles, object(apk(android(8))), ...windowsFiles("1.0.6"), ...windowsFiles("1.0.1")],
    { Windows: activeWindows });
  const report = await manageStorage(store, policy);
  match(report.failure, /could not be verified/);
  match(report.issues[0], /Android.*manifest is missing/);
  equal(report.deleted.length, 3);
  const unreadable = fakeStore(androidFiles, { Android: activeAndroid });
  unreadable.readActive = async () => { throw new Error("AccessDenied or invalid manifest"); };
  equal((await manageStorage(unreadable, policy)).deleted.length, 0);
  const incomplete = fakeStore(androidFiles.slice(1), { Android: activeAndroid });
  match((await manageStorage(incomplete, policy)).issues[0], /referenced.*missing/);
  const noRecovery = fakeStore(androidFiles.filter(object => object.Key !== apk(activeAndroid.previous)), { Android: activeAndroid });
  match((await manageStorage(noRecovery, policy)).issues[0], /referenced.*missing/);
});

test("dry run revalidates and reports candidates without deleting objects", async () => {
  const abandoned = object(apk(android(8)));
  const store = fakeStore([...androidFiles, abandoned], { Android: activeAndroid });
  const report = await manageStorage(store, { ...policy, dryRun: true });
  deepEqual(store.reads, ["Windows", "Android", "Android"]);
  deepEqual(report.eligible, [abandoned]);
  deepEqual(report.after, report.before);
  deepEqual(store.deleted, []);
  match(storageSummary(report), /Dry run\. Proposed: 1 object/);
});

test("a manifest change before a deletion batch protects an APK that was just promoted", async () => {
  const promoted = android(7);
  const store = fakeStore([...androidFiles, object(apk(promoted))]);
  let reads = 0;
  store.readActive = async platform => platform === "Windows" ? null :
    ++reads === 1 ? snapshot(activeAndroid) : snapshot({ ...promoted, previous: android(6), size: 12 });
  const report = await manageStorage(store, policy);
  match(report.issues[0], /manifest changed/);
  deepEqual(store.deleted, []);
});

test("cleanup revalidates again between delete batches", async () => {
  const expired = Array.from({ length: 1001 }, (_, index) => object(apk(android(index + 10))));
  const store = fakeStore([...androidFiles, ...expired]);
  let reads = 0;
  store.readActive = async platform => platform === "Windows" ? null :
    ++reads <= 2 ? snapshot(activeAndroid) : snapshot(activeAndroid, "changed");
  const report = await manageStorage(store, policy);
  equal(report.deleted.length, 1000);
  match(report.issues[0], /manifest changed/);
  equal(store.objects.some(object => object.Key === expired[1000].Key), true);
});

test("preflight uses all bucket bytes, credits exact retries and only reclaims when needed", async () => {
  const orphan = object(apk(android(8)), 24);
  const reused = object(apk(android(9)), 12);
  const other = object("other/app", 10);
  const store = fakeStore([...androidFiles, orphan, reused, other], { Android: activeAndroid });
  const uploads = [{ key: androidManifest, size: 25 }, { key: reused.Key, size: 12 }];
  const exact = await manageStorage(store, { ...policy, uploads, env: { R2_STORAGE_LIMIT_BYTES: "95" } });
  equal(exact.addedBytes, 5);
  equal(exact.deleted.length, 0);
  const reclaimed = await manageStorage(store, { ...policy, uploads, env: { R2_STORAGE_LIMIT_BYTES: "90" } });
  equal(reclaimed.failure, undefined);
  deepEqual(store.deleted, [orphan.Key]);
  equal(reclaimed.after.Bucket.bytes + reclaimed.addedBytes, 71);
});

test("preflight with insufficient eligible space retains protected and eligible objects", async () => {
  const malformed = object(apk(android(8)).replace("Life", "Other"), 500);
  const recent = object(apk(android(8)), 100, new Date(now));
  const expired = object(apk(android(9)), 1);
  const store = fakeStore([...androidFiles, malformed, recent, expired], { Android: activeAndroid });
  const uploads = [{ key: androidManifest, size: 15 }, { key: apk(android(10)), size: 12 }];
  const report = await manageStorage(store, { ...policy, uploads, env: { R2_STORAGE_LIMIT_BYTES: "600" } });
  equal(report.addedBytes, 12);
  match(report.failure, /600-byte limit/);
  deepEqual(store.deleted, []);
  await rejects(manageStorage(store, { ...policy, env: { R2_STORAGE_LIMIT_BYTES: "8GB" } }), /positive integer/);
});

test("R2 request errors and partial delete responses are surfaced with confirmed-only accounting", async () => {
  const extra = [object(apk(android(8))), object(apk(android(9)))];
  const store = fakeStore([...androidFiles, ...extra], { Android: activeAndroid });
  store.deleteObjects = async ([first, second]) =>
    ({ Deleted: [{ Key: first }], Errors: [{ Key: second, Code: "AccessDenied" }] });
  const report = await manageStorage(store, policy);
  deepEqual(report.deleted, [extra[0]]);
  match(report.issues[0], /1 of 2/);
  equal(report.after.Bucket.bytes, report.before.Bucket.bytes - 12);
  store.deleteObjects = async () => { throw new Error("R2 unavailable"); };
  match((await manageStorage(store, policy)).issues[0], /R2 unavailable/);
  store.listObjects = async () => { throw new Error("ListObjectsV2 failed"); };
  await rejects(manageStorage(store, policy), /ListObjectsV2 failed/);
});

test("S3 adapter follows every list page and rejects invalid pagination and manifest responses", async () => {
  const client = {
    async send(command) {
      equal(command.input.Bucket, "software-releases");
      return command.input.ContinuationToken
        ? { Contents: [object("second")] }
        : { IsTruncated: true, NextContinuationToken: "next", Contents: [object("first")] };
    },
  };
  deepEqual((await releaseStore(client).listObjects()).map(object => object.Key), ["first", "second"]);
  client.send = async () => ({ IsTruncated: true, NextContinuationToken: "same" });
  await rejects(releaseStore(client).listObjects(), /continuation token/);
  client.send = async () => ({ Body: Readable.from([Buffer.alloc(5)]), ETag: "tag" });
  await rejects(readManifestObject(client, androidManifest, 4, JSON.parse), /size limit/);
  client.send = async () => { throw Object.assign(new Error("Not present"), { name: "NoSuchKey" }); };
  equal(await readManifestObject(client, androidManifest, 4096, readAndroidManifest), null);
});

test("Android parser validates rollback metadata and accepts the deployed schema without history", () => {
  const parse = release => readAndroidManifest(Buffer.from(JSON.stringify(release)));
  const fields = { schema: 1, runId: "123", runNumber: 4, commit: "a".repeat(40) };
  deepEqual(parse({ ...legacyAndroid, ...fields }), { ...legacyAndroid, ...fields });
  deepEqual(parse({ ...activeAndroid, ...fields }).previous, activeAndroid.previous);
  throws(() => parse({ ...activeAndroid, ...fields, previous: android(7) }), /Invalid R2 Android/);
  throws(() => parse({ ...activeAndroid, ...fields, previous: { ...android(5), sha256: "Z".repeat(64) } }), /Invalid R2 Android/);
});

test("both production publishers and weekly maintenance share one uncancelled GitHub Actions queue", async () => {
  const files = ["desktop-v2-release.yml", "android-firebase-distribution.yml", "r2-release-maintenance.yml"];
  for (const name of files) {
    const workflow = await readFile(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
    match(workflow, /^concurrency:\r?\n  group: software-releases-r2\r?\n  queue: max\r?\n/m);
    equal(workflow.includes("cancel-in-progress: true"), false);
  }
});
