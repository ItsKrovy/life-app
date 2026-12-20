import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { maxShadowBytes, openShadow, parseShadow, readWorkspace, sealShadow, shadowDigest, shadowPaths, workspace } from "./shadow.ts";
import { newVaultKey } from "./vault.ts";

const encoder = new TextEncoder();
const scope = { ...workspace, keyEpoch: 1 };
const first = () => ({ ...scope, previous: null, revision: 1, operationId: randomUUID() });

test("native document vector and complete ordered batch reject routing changes, truncation and splices", async () => {
  const vector = JSON.parse(await readFile(new URL("interop/fixtures/shadow.json", import.meta.url), "utf8"));
  assert.equal(new TextDecoder().decode(await openShadow(new Uint8Array(32).fill(7),
    "11111111-2222-4333-8444-555555555555", scope, vector)), "Life · туршилт");
  const key = newVaultKey(), account = randomUUID();
  const input = Uint8Array.from(randomBytes(145_678));
  const header = first();
  const h = await sealShadow(key, account, header, input);
  const other = await sealShadow(key, account, header, input);
  assert.ok((await openShadow(key, account, scope, h)).every((v, i) => input[i] === v));
  const [a,b,c] = h.parts;
  for (const override of [{ operationId: randomUUID() }, { revision: 2, previous: "a".repeat(64) }, { keyEpoch: 2 },
    { batchId: other.batchId }, { version: 2 }, { kind: "sms" }, { recordId: "other" }, { extra: true },
    { parts: [a, a, c] }, { parts: [b, a, c] }, { parts: [a, b] }, { parts: [a, other.parts[1], c] },
    { parts: [a, b, c.slice(0, -3) + "!!!"] }]) {
    await assert.rejects(openShadow(key, account, scope, { ...h, ...override }));
  }
  await assert.rejects(openShadow(key, randomUUID(), scope, h));
  await assert.rejects(openShadow(newVaultKey(), account, scope, h));
  await assert.rejects(sealShadow(key, account, header, new Uint8Array(maxShadowBytes + 1)));
  assert.throws(() => parseShadow({ ...h, parts: Array(65).fill(a) }));
});

test("all document slots, exact monetary text, deletes, offline copies and a new key epoch survive clean restore", async () => {
  const account = randomUUID(), key = newVaultKey(), replacement = newVaultKey();
  const values: [string, string | null][] = shadowPaths.map((path, index) => [path, JSON.stringify({ id: "private-marker-" + index,
    nested: { minor: "900719925474099312", note: "synthetic private detail" } })]);
  const encode = (rows: unknown) => encoder.encode(JSON.stringify(rows));
  const initial = await sealShadow(key, account, first(), encode(values));
  for (const kind of ["pending", "base", "snapshot", "report", "sms"] as const) {
    const h = await sealShadow(key, account, { ...first(), kind }, encode(values));
    assert.ok(!JSON.stringify(h).includes("private-marker"));
    assert.deepEqual(readWorkspace(await openShadow(key, account, { ...scope, kind }, h)), values);
    await assert.rejects(openShadow(key, account, scope, h));
  }
  assert.throws(() => readWorkspace(encode(values.slice(1))));
  assert.throws(() => readWorkspace(encode(values.toReversed())));
  for (const [i, path] of shadowPaths.entries()) {
    const deleted = values.with(i, [path, null]);
    const second = await sealShadow(replacement, account, { ...first(), previous: await shadowDigest(initial),
      keyEpoch: 2, revision: 2 }, encode(deleted));
    const restored = JSON.parse(JSON.stringify(second));
    const result = readWorkspace(await openShadow(replacement, account, { ...scope, keyEpoch: 2 }, restored));
    assert.deepEqual(result, deleted);
    await assert.rejects(openShadow(key, account, { ...scope, keyEpoch: 2 }, restored));
    await assert.rejects(openShadow(replacement, account, { ...scope, keyEpoch: 2 }, { ...restored, previous: "b".repeat(64) }));
  }
});
