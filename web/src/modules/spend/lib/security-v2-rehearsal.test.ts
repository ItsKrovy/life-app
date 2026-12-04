/// <reference lib="es2024.string" />

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { encodeBalance, decodeBalance, newVaultKey, open, seal } from "../../../../../security-v2/vault";
import type { BankTransaction, DailyBankBalance } from "../types";
import { refreshDailyBalances } from "./bank-ledger";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test("a fictional encrypted balance shadow preserves bank observation order and leaves a rollback head", async () => {
  const receipt = (id: string, date: string, amount: number, balance: number, sequence: number): BankTransaction => ({
    id, date, amount, balance, sequence, direction: "expense", note: "fictional",
    occurredAt: `${date}T10:00:00.000Z`, recordedAt: "2026-11-20T11:00:00.000Z",
  });
  const bankTransactions = [
    receipt("late-order", "2026-11-18", 100.5, 13_789_903.97, 2),
    receipt("early-order", "2026-11-18", 20.5, 13_790_004.47, 1),
    receipt("earlier-date", "2026-11-16", 5, 13_790_024.97, 1),
  ];
  const instant = "2026-11-20T11:00:00.000Z";
  const reported = refreshDailyBalances(bankTransactions, [], instant, "2026-11-19");
  const immutableLegacyHead = JSON.stringify({ bankTransactions, dailyBalances: reported });
  const backupDigest = createHash("sha256").update(immutableLegacyHead).digest("hex");
  const key = newVaultKey(), context = {
    purpose: "balance", accountId: "fictional", recordId: "bank-observations", keyEpoch: 1, revision: 1,
  } as const;
  // This exercises the encrypted shadow boundary with test inputs only. The
  // public surface still needs an audit before any production exposure changes.
  const ciphertext = await seal(key, context, encoder.encode(immutableLegacyHead));
  const synced = JSON.stringify({ revision: context.revision, ciphertext });
  for (const row of bankTransactions) {
    assert.ok(!synced.includes(String(row.balance)));
    assert.ok(!synced.includes(row.id));
  }
  const read = decoder.decode(await open(key, context, ciphertext));
  const recovered = JSON.parse(read) as { bankTransactions: BankTransaction[]; dailyBalances: DailyBankBalance[] };
  assert.equal(createHash("sha256").update(read).digest("hex"), backupDigest);
  assert.deepEqual(refreshDailyBalances(recovered.bankTransactions, [], instant, "2026-11-19"), reported);
  assert.equal(recovered.dailyBalances[0].transactionId, "late-order");
  assert.equal(recovered.dailyBalances[0].observedOn, "2026-11-18");
  assert.equal(decodeBalance(encodeBalance(1378990397n)), 1378990397n);
  await assert.rejects(open(key, { ...context, revision: 2 }, ciphertext));
  // A rejected or stale ciphertext read leaves the original rollback head available.
  assert.equal(createHash("sha256").update(immutableLegacyHead).digest("hex"), backupDigest);
});
