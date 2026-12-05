import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { buildEvidenceName, publishApproved, signApproval } from "./approval.mjs";
import { vercelPromotion, workerDeployment } from "./provider-deployments.mjs";

async function fixture(t, { destination = "fictional-target", name = "candidate.dat",
  bytes = Buffer.from("fictional signed release candidate\n") } = {}) {
  const root = await mkdtemp(join(tmpdir(), "life-release-rehearsal-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inbox = join(root, "upload");
  const state = join(root, "publisher");
  const published = join(root, "published.dat");
  await mkdir(inbox);
  await mkdir(state, { mode: 0o700 });
  await mkdir(join(state, "receipts"), { mode: 0o700 });
  await writeFile(join(state, "head.json"), "null\n");
  await writeFile(join(inbox, name), bytes);
  const evidence = Buffer.from('{"checks":["fictional build check"]}\n');
  await writeFile(join(inbox, buildEvidenceName), evidence);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const approval = {
    repository: "fictional/life", ref: "refs/heads/release", commit: "a".repeat(40), destination,
    previousReceipt: null, buildEvidence: createHash("sha256").update(evidence).digest("hex"),
    issuedAt: Date.now(), expiresAt: Date.now() + 60_000,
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
  return { inbox, state, published, name, bytes, evidence, approval, privateKey, options, signed };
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
  assert.deepEqual(await readFile(join(f.state, "receipts", receipt, buildEvidenceName)), f.evidence);
  await assert.rejects(release(), /stale or out of order/);
});

test("missing and replaced build evidence cannot reach a provider", async t => {
  const f = await fixture(t);
  const path = join(f.inbox, buildEvidenceName);
  await rm(path);
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), { code: "ENOENT" });
  await writeFile(path, Buffer.alloc(f.evidence.length, 0x41));
  await assert.rejects(publishApproved({ ...f.options, ...f.signed }), /digest differs/);
  await assert.rejects(readFile(f.published), { code: "ENOENT" });
});

test("the installed launcher uses its own destination policy and consumes a signed handoff", async t => {
  const f = await fixture(t);
  const install = join(f.state, "program");
  await mkdir(install);
  for (const name of ["publish.mjs", "approval.mjs"]) await copyFile(new URL(name, import.meta.url), join(install, name));
  const { approver, ...policy } = f.options.policy;
  const key = approver.export({ type: "spki", format: "pem" });
  await writeFile(join(install, "publisher-policy.mjs"), `
    import { createPublicKey } from "node:crypto";
    import { copyFile } from "node:fs/promises";
    import { join } from "node:path";
    export const destinations = { [${JSON.stringify(policy.destination)}]: {
      state: ${JSON.stringify(f.state)},
      policy: { ...${JSON.stringify(policy)}, approver: createPublicKey(${JSON.stringify(key)}) },
      resolveRef: async () => ${JSON.stringify(f.approval.commit)},
      publish: ({ artifacts }) => copyFile(join(artifacts, ${JSON.stringify(f.name)}), ${JSON.stringify(f.published)}),
    }};
  `);
  const execute = destination => promisify(execFile)(process.execPath, [join(install, "publish.mjs"), destination, f.inbox]);
  await writeFile(join(f.inbox, "approval.json"), f.signed.payload);
  await writeFile(join(f.inbox, "approval.sig"), Buffer.alloc(64));
  await assert.rejects(execute(policy.destination), { code: 1 });
  await writeFile(join(f.inbox, "approval.sig"), f.signed.signature);
  await assert.rejects(execute("other-target"), { code: 1 });
  const result = await execute(policy.destination);
  assert.match(result.stdout.trim(), /^[a-f0-9]{64}$/u);
  assert.deepEqual(await readFile(f.published), f.bytes);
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

test("Vercel promotes only the approved ready deployment and verifies both aliases", async t => {
  const destination = "test-vercel";
  const projectId = "prj_fictional";
  const teamId = "team_test";
  const domains = ["alpha.test", "beta.test"];
  const commit = "a".repeat(40);
  const [previous, version] = ["dpl_old", "dpl_approved"];
  const f = await fixture(t, { destination, name: "deployment.json",
    bytes: Buffer.from(JSON.stringify({ commit, previous, version })) });
  let current = previous;
  let target = "preview";
  let liveDomains = domains;
  let writes = 0;
  const fetcher = async (url, request) => {
    assert.equal(url.origin, "https://api.vercel.com");
    assert.equal(url.searchParams.get("teamId"), teamId);
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.Authorization, "Bearer fixture-token");
    if (url.pathname === `/v13/deployments/${version}`) {
      assert.equal(request.method, "GET");
      return Response.json({ id: version, projectId, target, readyState: "READY", meta: { lifeReleaseCommit: commit } });
    }
    if (url.pathname === `/v9/projects/${projectId}/domains`) {
      assert.equal(request.method, "GET");
      assert.equal(url.searchParams.get("production"), "true");
      return Response.json({ pagination: { next: null }, domains: liveDomains.map(name => ({ name, projectId, verified: true })) });
    }
    const alias = url.pathname.split("/").at(-1);
    if (domains.includes(alias)) {
      assert.equal(request.method, "GET");
      return Response.json({ alias, projectId, deploymentId: current });
    }
    assert.equal(url.pathname, `/v10/projects/${projectId}/promote/${version}`);
    assert.equal(request.method, "POST");
    writes++;
    current = version;
    return new Response(null, { status: 204 });
  };
  const configure = () => vercelPromotion({ destination, teamId, projectId, domains,
    token: "fixture-token", fetcher, pause: async () => {} });
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, publish: configure() }), /readiness/);
  assert.equal(writes, 0);
  // Discard the isolated journal after observing the provider's unchanged aliases.
  await rm(join(f.state, "pending"), { recursive: true });
  target = "production";
  liveDomains = [...domains, "unapproved.test"];
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, publish: configure() }), /domain inventory/);
  assert.equal(writes, 0);
  await rm(join(f.state, "pending"), { recursive: true });
  liveDomains = domains;
  await publishApproved({ ...f.options, ...f.signed, publish: configure() });
  assert.equal(writes, 1);
  assert.equal(current, version);
});

test("Cloudflare Worker verifies the approved version and leaves uncertain writes for reconciliation", async t => {
  const destination = "test-worker";
  const accountId = "1".repeat(32);
  const script = "fixture-worker";
  const commit = "a".repeat(40);
  const previous = "eeeeeeee-0000-0000-0000-000000000000";
  const version = "aaaaaaaa-0000-0000-0000-000000000000";
  const f = await fixture(t, { destination, name: "deployment.json",
    bytes: Buffer.from(JSON.stringify({ commit, previous, version })) });
  const resource = `/client/v4/accounts/${accountId}/workers/scripts/${script}`;
  let current = previous;
  let writes = 0;
  const fetcher = async (url, request) => {
    assert.equal(url.origin, "https://api.cloudflare.com");
    if (url.pathname === `${resource}/versions/${version}`) {
      assert.equal(request.method, "GET");
      return Response.json({ success: true, result: { id: version, annotations: { "workers/tag": commit } } });
    }
    assert.equal(url.pathname, `${resource}/deployments`);
    if (request.method === "GET") {
      return Response.json({ success: true, result: { deployments: [{ versions: [{ version_id: current, percentage: 100 }] }] } });
    }
    assert.equal(request.method, "POST");
    assert.deepEqual(JSON.parse(request.body), { strategy: "percentage", versions: [{ version_id: version, percentage: 100 }] });
    writes++;
    throw new Error("Provider timeout");
  };
  const publish = workerDeployment({ destination, accountId, script, token: "fixture-token", fetcher });
  current = "dddddddd-0000-0000-0000-000000000000";
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, publish }), /moved since approval/);
  assert.equal(writes, 0);
  await rm(join(f.state, "pending"), { recursive: true });
  current = previous;
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, publish }), /Provider timeout/);
  await assert.rejects(publishApproved({ ...f.options, ...f.signed, publish }), { code: "EEXIST" });
  assert.equal(writes, 1);
});
