import { createHash, timingSafeEqual } from "node:crypto";
import { decodeBase64Url, parseEnvelope } from "../vault.ts";

export type VaultRecord = {
  accountId: string;
  revision: number;
  wrappedKey: string;
  recoveryWrappedKey: string;
  verifier: string;
};

export type VaultChange = { wrappedKey: string; approval: string; verifier: string };

export function publicVault(vault?: VaultRecord | null) {
  if (!vault) return null;
  const { accountId, revision, wrappedKey, recoveryWrappedKey } = vault;
  return { accountId, revision, wrappedKey, recoveryWrappedKey };
}

function canonical(value: string, size: number) {
  try { return decodeBase64Url(value).length === size; } catch { return false; }
}

function envelope(wire: string) {
  try { return parseEnvelope(wire).ciphertext.length === 48; } catch { return false; }
}

export function validInitialVault(record: VaultRecord) {
  return record.revision === 1 && record.accountId.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(record.accountId) &&
    canonical(record.verifier, 32) && envelope(record.wrappedKey) && envelope(record.recoveryWrappedKey) &&
    record.wrappedKey !== record.recoveryWrappedKey;
}

// The authority never receives the AES keys. Only a client can check the
// contents of a new envelope. Keep the independent recovery copy immutable.
export function rewrap(current: VaultRecord, change: VaultChange): VaultRecord | null {
  if (!canonical(change.approval, 32) || !canonical(change.verifier, 32) ||
      !timingSafeEqual(createHash("sha256").update(change.approval).digest(), decodeBase64Url(current.verifier)) ||
      change.verifier === current.verifier || !envelope(change.wrappedKey) ||
      change.wrappedKey === current.wrappedKey || change.wrappedKey === current.recoveryWrappedKey ||
      current.revision >= 2147483647) return null;
  return { ...current, revision: current.revision + 1, wrappedKey: change.wrappedKey, verifier: change.verifier };
}
