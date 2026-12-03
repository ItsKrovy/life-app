import { compareVersions, manifestKey as windowsManifest, versionPattern } from "./format.mjs";

export const androidManifest = "android/latest.json";
export const warningBytes = 7_000_000_000;
const defaultLimit = 8_000_000_000;
const day = 24 * 60 * 60 * 1000;
const platforms = ["Windows", "Android"];
const desktopPackage = /^(desktop-v2\/packages\/([^/]+)\/[0-9]+-[0-9]+-[a-f0-9]{16}\/)([^/]+)$/;
const androidPackage = /^android\/packages\/([1-9][0-9]{0,9})\/([a-f0-9]{64})\/Life-([^/]+)\.apk$/;

function androidIdentity(release) {
  return release && typeof release.versionName === "string" && versionPattern.test(release.versionName) &&
    Number.isInteger(release.versionCode) && release.versionCode >= 1 && release.versionCode <= 2_100_000_000 &&
    typeof release.sha256 === "string" && release.sha256.length === 64 && /^[a-f0-9]+$/.test(release.sha256);
}

function androidKey(release) {
  return `android/packages/${release.versionCode}/${release.sha256}/Life-${release.versionName}.apk`;
}

export function readAndroidManifest(bytes) {
  const release = JSON.parse(bytes.toString("utf8"));
  if (!androidIdentity(release) || release.schema !== 1 ||
      typeof release.runId !== "string" || !/^[1-9][0-9]{0,23}$/.test(release.runId) ||
      typeof release.commit !== "string" || release.commit.length !== 40 || !/^[a-f0-9]+$/.test(release.commit) ||
      !Number.isSafeInteger(release.runNumber) || release.runNumber < 1 ||
      !Number.isInteger(release.size) || release.size < 1 || release.size > 100_000_000 ||
      (release.previous !== undefined && release.previous !== null && (
        !androidIdentity(release.previous) || release.previous.versionCode >= release.versionCode ||
        compareVersions(release.previous.versionName, release.versionName) >= 0
      ))) throw new Error("Invalid R2 Android release manifest.");
  return release;
}

function identifyPackage(key, platform) {
  if (platform === "Windows") {
    const match = desktopPackage.exec(key);
    if (!match || match[0] !== key || !versionPattern.test(match[2])) return null;
    const [, directory, version, name] = match;
    const installer = `Life-WPF-${version}-x64-setup.exe`;
    if (![installer, installer + ".sha256", `LifeWpf-${version}-stable-full.nupkg`].includes(name)) return null;
    return { id: directory };
  }
  const match = androidPackage.exec(key);
  if (!match || match[0] !== key) return null;
  const identity = { id: key, versionCode: Number(match[1]), sha256: match[2], versionName: match[3] };
  return androidIdentity(identity) ? identity : null;
}

function settings(env) {
  function integer(name, fallback) {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(value)) {
      throw new Error(`${name} must be a positive integer.`);
    }
    return value;
  }
  const graceDays = integer("R2_RELEASE_GRACE_DAYS", 30);
  if (!Number.isSafeInteger(graceDays * day)) throw new Error("R2_RELEASE_GRACE_DAYS is too large.");
  return { graceDays, limitBytes: integer("R2_STORAGE_LIMIT_BYTES", defaultLimit) };
}

function inventory(objects) {
  const byKey = new Map();
  for (const object of objects) {
    if (typeof object.Key !== "string" || !object.Key || byKey.has(object.Key) ||
        !Number.isSafeInteger(object.Size) || object.Size < 0) throw new Error("Invalid R2 object inventory.");
    byKey.set(object.Key, object);
  }
  if (!Number.isSafeInteger(totalSize(byKey.values()))) throw new Error("R2 bucket size exceeds safe accounting range.");
  return byKey;
}

function totalSize(objects) {
  let bytes = 0;
  for (const object of objects) bytes += object.Size;
  return bytes;
}

function measure(objects) {
  const rows = Object.fromEntries(["Bucket", ...platforms, "Other"].map(name => [name, { count: 0, bytes: 0 }]));
  for (const { Key, Size } of objects) {
    const platform = Key.startsWith("desktop-v2/") ? "Windows" : Key.startsWith("android/") ? "Android" : "Other";
    for (const row of [rows.Bucket, rows[platform]]) {
      row.count++;
      row.bytes += Size;
    }
  }
  return rows;
}

function pendingUploads(uploads, objects) {
  const pending = new Set();
  let addedBytes = 0;
  const platform = uploads[0]?.key === windowsManifest ? "Windows" : "Android";
  for (const { key, size } of uploads) {
    if (typeof key !== "string" || pending.has(key) || !Number.isSafeInteger(size) || size < 1) {
      throw new Error("Invalid planned R2 upload.");
    }
    if (key === (platform === "Windows" ? windowsManifest : androidManifest)) {
      addedBytes += Math.max(0, size - (objects.get(key)?.Size ?? 0));
    } else {
      if (!identifyPackage(key, platform)) throw new Error("Unexpected planned release package key.");
      const existing = objects.get(key);
      if (existing && existing.Size !== size) throw new Error("An immutable R2 package has an unexpected size.");
      if (!existing) addedBytes += size;
    }
    pending.add(key);
  }
  if (!pending.has(platform === "Windows" ? windowsManifest : androidManifest) || pending.size < 2) {
    throw new Error("Expected a release manifest and its planned packages.");
  }
  return { pending, addedBytes };
}

function retention(platform, active, groups, objects, pending, cutoff) {
  const { release } = active;
  const protectedIds = new Set();
  function requireObject(key, size) {
    const object = objects.get(key);
    if (!object || object.Size === 0 || (size !== undefined && object.Size !== size)) {
      throw new Error("A package referenced by the release manifest is missing or has an unexpected size.");
    }
  }
  if (platform === "Windows") {
    const { directory, installer, feed, history } = release;
    const update = feed.Assets[0];
    requireObject(directory + installer.fileName, installer.size);
    requireObject(directory + installer.fileName + ".sha256");
    requireObject(directory + update.FileName, update.Size);
    for (const id of [directory, ...history]) protectedIds.add(id);
  } else {
    const key = androidKey(release);
    requireObject(key, release.size);
    protectedIds.add(key);
    if (release.previous) {
      const previous = androidKey(release.previous);
      requireObject(previous);
      protectedIds.add(previous);
    }
  }

  let graceGroups = 0;
  let legacyGroups = 0;
  const expired = [];
  for (const group of groups.values()) {
    if (protectedIds.has(group.id) || group.objects.some(object => pending.has(object.Key))) continue;
    if (platform === "Android" && release.previous === undefined && group.versionCode < release.versionCode &&
        compareVersions(group.versionName, release.versionName) < 0) {
      legacyGroups++;
      continue;
    }
    if (group.objects.some(object => !(object.LastModified instanceof Date) ||
          !Number.isFinite(object.LastModified.getTime()) || object.LastModified.getTime() >= cutoff)) {
      graceGroups++;
      continue;
    }
    expired.push(...group.objects);
  }
  return { platform, active, expired, protectedIds, graceGroups, legacyGroups };
}

async function planPlatform(store, platform, objects, pending, cutoff) {
  const groups = new Map();
  for (const object of objects.values()) {
    const identity = identifyPackage(object.Key, platform);
    if (!identity) continue;
    if (!groups.has(identity.id)) groups.set(identity.id, { ...identity, objects: [] });
    groups.get(identity.id).objects.push(object);
  }
  const active = await store.readActive(platform);
  if (active) return retention(platform, active, groups, objects, pending, cutoff);
  const key = platform === "Windows" ? windowsManifest : androidManifest;
  if (groups.size || objects.has(key)) throw new Error("The active manifest is missing. Packages were left in place.");
  return { platform, expired: [], protectedIds: new Set(), graceGroups: 0, legacyGroups: 0 };
}

async function deleteExpired(store, plan, confirmed, dryRun) {
  for (let start = 0; start < plan.expired.length; start += 1000) {
    const batch = plan.expired.slice(start, start + 1000);
    const latest = await store.readActive(plan.platform);
    if (!latest || latest.etag !== plan.active.etag || !latest.bytes.equals(plan.active.bytes)) {
      throw new Error("The active manifest changed during cleanup. Retry with a fresh inventory.");
    }
    if (dryRun) continue;
    const response = await store.deleteObjects(batch.map(object => object.Key));
    const deleted = new Set((response.Deleted ?? []).map(object => object.Key));
    const failures = new Set((response.Errors ?? []).map(object => object.Key));
    const succeeded = batch.filter(object => deleted.has(object.Key) && !failures.has(object.Key));
    confirmed.push(...succeeded);
    if (response.Errors?.length || succeeded.length !== batch.length) {
      throw new Error(`R2 confirmed ${succeeded.length} of ${batch.length} package deletions. Retry maintenance.`);
    }
  }
}

export async function manageStorage(store, { env = process.env, now = Date.now(), uploads, dryRun = false } = {}) {
  const { graceDays, limitBytes } = settings(env);
  const objects = inventory(await store.listObjects());
  const before = measure(objects.values());
  const { addedBytes, pending } = uploads ? pendingUploads(uploads, objects) : { addedBytes: 0, pending: new Set() };
  const plans = [];
  const issues = [];
  const deleted = [];
  let failure;

  for (const platform of platforms) {
    try {
      plans.push(await planPlatform(store, platform, objects, pending, now - graceDays * day));
    } catch (error) {
      issues.push(`${platform} cleanup skipped. ${error.message}`);
    }
  }
  const eligible = plans.flatMap(plan => plan.expired);
  const projected = before.Bucket.bytes + addedBytes;
  const needsSpace = uploads && projected > limitBytes;
  const canFit = projected - totalSize(eligible) <= limitBytes;
  if (!uploads || (needsSpace && canFit)) {
    for (const plan of plans) {
      try {
        await deleteExpired(store, plan, deleted, dryRun);
      } catch (error) {
        issues.push(`${plan.platform} cleanup stopped. ${error.message}`);
        failure = "R2 cleanup could not be completed. See the storage summary and retry.";
      }
    }
  }
  for (const { Key } of deleted) objects.delete(Key);
  const after = measure(objects.values());
  if (uploads && after.Bucket.bytes + addedBytes > limitBytes) {
    failure = `R2 publication blocked. ${before.Bucket.bytes} bytes stored, ${addedBytes} additional bytes planned, ` +
      `${totalSize(eligible)} bytes eligible and ${totalSize(deleted)} bytes reclaimed. ` +
      `The ${limitBytes}-byte limit would be exceeded. Review the R2 storage summary.`;
  } else if (!uploads && issues.length) {
    failure ??= "One or more R2 release manifests could not be verified. See the storage summary.";
  }
  return { before, after, plans, issues, failure, eligible, deleted, limitBytes, graceDays, addedBytes,
    projected: uploads ? projected : undefined, dryRun };
}

function displayBytes(bytes) {
  return `${bytes.toLocaleString("en-US")} bytes (${(bytes / 1e9).toFixed(3)} GB)`;
}

export function storageSummary(report) {
  const { before, after, plans, issues, eligible, deleted, limitBytes, graceDays, projected, addedBytes, dryRun, failure } = report;
  const lines = [
    "## R2 release storage",
    "",
    `Bucket inventory with a ${displayBytes(limitBytes)} publication limit and a ${graceDays}-day grace period.`,
    "",
    "| Scope | Listed objects | Listed size | Objects after confirmed deletions | Size after confirmed deletions |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...Object.keys(before).map(name =>
      `| ${name} | ${before[name].count} | ${displayBytes(before[name].bytes)} | ${after[name].count} | ${displayBytes(after[name].bytes)} |`),
    "",
    ...plans.map(({ platform, protectedIds, graceGroups, legacyGroups }) => {
      const versions = [...protectedIds].map(id => platform === "Windows" ? id.split("/")[2] : androidPackage.exec(id)[3]);
      return `- ${platform} protected releases: ${versions.join(", ") || "none"}. ${graceGroups} package group(s) in grace or missing timestamps` +
        (legacyGroups ? `, plus ${legacyGroups} potential legacy predecessors` : "") + ".";
    }),
    `- ${dryRun ? "Dry run. Proposed" : "Eligible"}: ${eligible.length} object(s), ${displayBytes(totalSize(eligible))}.`,
    `- Deleted: ${deleted.length} object(s). Reclaimed ${displayBytes(totalSize(deleted))}.`,
    ...issues.map(issue => `- ${issue.replace(/[\r\n]+/g, " ")}`),
  ];
  if (projected !== undefined) lines.push(
    `- Projected peak with this publication and confirmed deletions: ${displayBytes(after.Bucket.bytes + addedBytes)}.`,
  );
  if (failure) lines.push("", failure);
  return lines.join("\n") + "\n";
}
