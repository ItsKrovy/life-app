import { createHash, sign, verify } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const digestPattern = /^[a-f0-9]{64}$/u;
const artifactName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/u;
const approvalContext = "life-app-release-approval/v1\n";
const maxApprovalLifetimeMs = 48 * 60 * 60 * 1000;
export const buildEvidenceName = "build-evidence.json";
const maxBuildEvidenceBytes = 4 * 1024 * 1024;

function canonicalApproval(value) {
  const artifacts = value.artifacts.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }));
  return Buffer.from(JSON.stringify({
    version: 1, repository: value.repository, ref: value.ref, commit: value.commit,
    destination: value.destination, previousReceipt: value.previousReceipt,
    buildEvidence: value.buildEvidence, issuedAt: value.issuedAt, expiresAt: value.expiresAt, artifacts,
  }));
}

function signedMessage(payload) {
  return Buffer.concat([Buffer.from(approvalContext), payload]);
}

// Review and signing run on an owner-controlled system, outside candidate CI.
export function signApproval(approval, privateKey) {
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("An Ed25519 approval key is required");
  const payload = canonicalApproval(approval);
  return { payload, signature: sign(null, signedMessage(payload), privateKey) };
}

function verifyApproval(payload, signature, policy, now) {
  if (payload.length > 16_384 || signature.length !== 64 || policy.approver.asymmetricKeyType !== "ed25519" ||
      !verify(null, signedMessage(payload), policy.approver, signature)) throw new Error("Invalid release approval signature");
  const approval = JSON.parse(payload.toString("utf8"));
  if (!payload.equals(canonicalApproval(approval)) || approval.repository !== policy.repository ||
      approval.ref !== policy.ref || approval.destination !== policy.destination ||
      !/^[a-f0-9]{40}$/u.test(approval.commit) || !digestPattern.test(approval.buildEvidence) ||
      (approval.previousReceipt !== null && !digestPattern.test(approval.previousReceipt))) {
    throw new Error("Release approval does not match publisher policy");
  }
  if (!Number.isSafeInteger(approval.issuedAt) || !Number.isSafeInteger(approval.expiresAt) ||
      approval.issuedAt > now || approval.expiresAt <= now || approval.expiresAt <= approval.issuedAt ||
      approval.expiresAt - approval.issuedAt > maxApprovalLifetimeMs) throw new Error("Release approval has expired or is invalid");

  const expectedNames = Object.keys(policy.artifacts).sort();
  if (!expectedNames.length || approval.artifacts.length !== expectedNames.length ||
      approval.artifacts.some(({ name, bytes, sha256 }, index) => name !== expectedNames[index] ||
        name === buildEvidenceName || !artifactName.test(name) || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > policy.artifacts[name] ||
        !digestPattern.test(sha256))) throw new Error("Release artifact inventory does not match publisher policy");
  return approval;
}

async function stageArtifact(inbox, stage, artifact, maxBytes) {
  const input = await open(join(inbox, artifact.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await input.stat();
    const expectedBytes = artifact.bytes ?? info.size;
    if (!info.isFile() || info.size !== expectedBytes || expectedBytes < 1 || expectedBytes > maxBytes) {
      throw new Error("Release artifact size or type differs from approval or publisher limits");
    }
    const output = await open(join(stage, artifact.name), "wx", 0o400);
    const hash = createHash("sha256");
    let bytes = 0;
    const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, expectedBytes));
    try {
      while (true) {
        const { bytesRead } = await input.read(buffer);
        if (bytesRead === 0) break;
        bytes += bytesRead;
        if (bytes > expectedBytes) throw new Error("Release artifact grew while staging");
        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        await output.writeFile(chunk);
      }
      if (bytes !== expectedBytes || hash.digest("hex") !== artifact.sha256) throw new Error("Release artifact digest differs from approval");
      await output.sync();
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

async function syncDirectory(path) {
  const directory = await open(path, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

// The pinned publisher installs the policy, resolver and adapter, and chooses
// both directory paths. Candidate CI controls the inbox contents. The state
// directory has one head file per destination (initially "null\n") and a receipts
// directory. The adapter publishes only staged bytes.
export async function publishApproved({ payload, signature, inbox, state, policy, resolveRef, publish }) {
  const approval = verifyApproval(payload, signature, policy, Date.now());
  const receipt = createHash("sha256").update(signedMessage(payload)).digest("hex");
  const head = join(state, "head.json");
  const staging = join(state, "pending");
  const staged = join(staging, "artifacts");
  const receipts = join(state, "receipts");
  for (const path of [state, receipts]) {
    const metadata = await lstat(path);
    if (!metadata.isDirectory() || metadata.uid !== process.getuid() || (metadata.mode & 0o077) !== 0) {
      throw new Error("Publisher state requires owner-only directories");
    }
  }
  await mkdir(staging, { mode: 0o700 });
  let publishing = false;
  try {
    if (JSON.parse(await readFile(head, "utf8")) !== approval.previousReceipt) throw new Error("Release approval is stale or out of order");
    await mkdir(staged, { mode: 0o700 });
    for (const artifact of approval.artifacts) await stageArtifact(inbox, staged, artifact, artifact.bytes);
    await stageArtifact(inbox, staging, { name: buildEvidenceName, sha256: approval.buildEvidence }, maxBuildEvidenceBytes);
    if (await resolveRef(policy.repository, policy.ref) !== approval.commit) throw new Error("Approved commit is no longer at the trusted ref");
    if (Date.now() >= approval.expiresAt) throw new Error("Release approval expired during staging");
    await writeFile(join(staging, "approval.json"), payload, { mode: 0o400, flag: "wx", flush: true });
    await writeFile(join(staging, "approval.sig"), signature, { mode: 0o400, flag: "wx", flush: true });
    await syncDirectory(staged);
    await syncDirectory(staging);
    await syncDirectory(state);
    publishing = true;
    await publish({ approval, receipt, artifacts: staged });
    await writeFile(join(staging, "head.json"), JSON.stringify(receipt) + "\n", { mode: 0o600, flag: "wx", flush: true });
    await rename(join(staging, "head.json"), head);
    await syncDirectory(state);
    await rename(staging, join(receipts, receipt));
    await syncDirectory(receipts);
    await syncDirectory(state);
    return receipt;
  } catch (error) {
    // Once an adapter has been called, its external outcome may be uncertain.
    // Preserve the journal and block further calls until the operator reconciles it.
    if (!publishing) await rm(staging, { recursive: true });
    throw error;
  }
}
