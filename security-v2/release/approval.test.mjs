import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { publishApproved, signApproval } from "./approval.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "life-release-rehearsal-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inbox = join(root, "upload");
  const state = join(root, "publisher");
  const published = join(root, "published.dat");
  const name = "candidate.dat";
  const bytes = Buffer.from("fictional signed release candidate\n");
  await mkdir(inbox);
  await mkdir(state, { mode: 0o700 });
  await mkdir(join(state, "receipts"), { mode: 0o700 });
  await writeFile(join(state, "head.json"), "null\n");
  await writeFile(join(inbox, name), bytes);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const approval = {
    repository: "fictional/life", ref: "refs/heads/release", commit: "a".repeat(40), destination: "fictional-target",
    previousReceipt: null, buildEvidence: "c".repeat(64), issuedAt: Date.now(), expiresAt: Date.now() + 60_000,
    artifacts: [{ name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }],
  };
  const policy = { repository: approval.repository, ref: approval.ref, destination: approval.destination,
    approver: publicKey, artifacts: { [name]: 1024 } };
  const options = {
    inbox, state, policy,
    resolveRef: async (repo, ref) => {
      assert.equal(repo, policy.repository);
      assert.equal(ref, policy.ref);
      return approval.commit;
    },
    publish: async ({ artifacts }) => writeFile(published, await readFile(join(artifacts, name)), { flag: "wx" }),
  };
  const signed = signApproval(approval, privateKey);
  return { inbox, state, published, name, bytes, approval, privateKey, options, signed };
}

test("the trusted publisher releases its private copy and consumes the approval once", async t => {
  const f = await fixture(t);
  const release = () => publishApproved({ ...f.options, ...f.signed, publish: async verified => {
    await writeFile(join(f.inbox, f.name), "replacement from candidate CI");
    await f.options.publish(verified);
  } });
  const receipt = await release();
  assert.deepEqual(await readFile(f.published), f.bytes);
  assert.equal(await readFile(join(f.state, "receipts", receipt, "approval.json"), "utf8"), f.signed.payload.toString());
  await assert.rejects(release(), /stale or out of order/);
});

test("an untrusted CI signer and edited approval cannot authorize a release", async t => {
  const f = await fixture(t);
  const candidateKey = generateKeyPairSync("ed25519").privateKey;
  const alternate = signApproval(f.approval, candidateKey);
  await assert.rejects(publishApproved({ ...f.options, ...alternate }), /Invalid release approval signature/);
  const edited = Buffer.from(f.signed.payload.toString().replace(f.approval.commit, "0".repeat(40)));
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, payload: edited }), /Invalid release approval signature/);
  await assert.rejects(readFile(f.published), { code: "ENOENT" });
});

test("a trusted signature cannot override the repository, ref, destination, inventory or expiry policy", async t => {
  const f = await fixture(t);
  for (const edit of [{ repository: "fictional/other" }, { ref: "refs/heads/candidate" }, { destination: "other" },
    { artifacts: [] }, { expiresAt: f.approval.issuedAt }]) {
    const signed = signApproval({ ...f.approval, ...edit }, f.privateKey);
    await assert.rejects(publishApproved({ ...f.options, ...signed }), /policy|expired/);
  }
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, resolveRef: async () => "b".repeat(40) }), /trusted ref/);
  await assert.rejects(readFile(f.published), { code: "ENOENT" });
});

test("a candidate cannot substitute an equal-length artifact or a symbolic link", async t => {
  const f = await fixture(t);
  const artifact = join(f.inbox, f.name);
  await writeFile(artifact, Buffer.alloc(f.bytes.length, 0x41));
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), /digest differs/);
  await rm(artifact);
  await symlink(join(f.state, "head.json"), artifact);
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), { code: "ELOOP" });
  await assert.rejects(readFile(f.published), { code: "ENOENT" });
});

test("concurrent requests and uncertain provider responses leave one durable pending release", async t => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  const failure = Promise.withResolvers();
  const attempt = publishApproved({ ...f.options, ...f.signed, publish: async () => {
    started.resolve();
    return failure.promise;
  } });
  await started.promise;
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), { code: "EEXIST" });
  failure.reject(new Error("Provider timeout"));
  await assert.rejects(attempt, /Provider timeout/);
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), { code: "EEXIST" });
  assert.equal(await readFile(join(f.state, "head.json"), "utf8"), "null\n");
  assert.deepEqual(await readFile(join(f.state, "pending", "approval.sig")), f.signed.signature);
});
