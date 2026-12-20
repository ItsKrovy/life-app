import { decodeBase64Url, newVaultKey, unwrapVaultKey, wrapVaultKey, type RecordContext } from "../vault.ts";
import { vaultApproval } from "../vault-approval.ts";

type Key = Uint8Array<ArrayBuffer>;
export type VaultRecord = {
  accountId: string;
  revision: number;
  wrappedKey: string;
  recoveryWrappedKey: string;
};

function context(accountId: string, revision: number, recovery = false): RecordContext {
  return { purpose: "vault-key", accountId, keyEpoch: 1, recordId: recovery ? "recovery" : "credential",
    revision: recovery ? 1 : revision };
}

async function checkedWrap(key: Key, aad: RecordContext, vaultKey: Key) {
  const wire = await wrapVaultKey(key, aad, vaultKey);
  const check = await unwrapVaultKey(key, aad, wire);
  try {
    if (!check.every((byte, i) => byte === vaultKey[i])) throw new Error("vault_failed");
    return wire;
  } finally { check.fill(0); }
}

export async function createVault(unlock: Key, recovery: Key) {
  const accountId = crypto.randomUUID();
  const vaultKey = newVaultKey();
  try {
    return {
      accountId,
      wrappedKey: await checkedWrap(unlock, context(accountId, 1), vaultKey),
      recoveryWrappedKey: await checkedWrap(recovery, context(accountId, 1, true), vaultKey),
      verifier: (await vaultApproval(vaultKey, accountId, 1)).verifier,
    };
  } finally { vaultKey.fill(0); }
}

export async function openVault(record: VaultRecord, source: Key | string) {
  const recovery = typeof source === "string";
  try {
    if (recovery && (source.length !== 47 || !source.startsWith("LV1-"))) throw new Error();
    const key = recovery ? decodeBase64Url(source.slice(4)) : source;
    try {
      return await unwrapVaultKey(key, context(record.accountId, record.revision, recovery),
        recovery ? record.recoveryWrappedKey : record.wrappedKey);
    } finally { if (recovery) key.fill(0); }
  } catch {
    throw new Error(recovery ? "vault_recovery_failed" : "vault_failed");
  }
}

export async function replaceVaultCredential(record: VaultRecord, source: Key | string, nextUnlock: Key) {
  const key = await openVault(record, source);
  try {
    const { accountId, revision } = record;
    return {
      wrappedKey: await checkedWrap(nextUnlock, context(accountId, revision + 1), key),
      approval: (await vaultApproval(key, accountId, revision)).approval,
      verifier: (await vaultApproval(key, accountId, revision + 1)).verifier,
    };
  } finally { key.fill(0); }
}
