import { decodeBalance, decodeBase64Url, encodeBalance, encodeBase64Url, open, seal, type RecordContext } from "./vault.ts";

type Observation = {
  receiptId: string;
  localDate: string;
  occurredAt: string;
  recordedAt: string;
  sequence: number;
  direction: "income" | "expense";
  amountMinor: bigint;
  balanceMinor: bigint;
};

type SourceReceipt = {
  id: string;
  date: string;
  occurredAt: string;
  recordedAt: string;
  sequence: number;
  direction: Observation["direction"];
  amount: number;
  balance: number;
};

type Context = Omit<RecordContext, "purpose" | "recordId">;
type EncryptedObservation = { id: string; ciphertext: string };
export type ObservationBatch = { version: 1 | 2; keyEpoch: number; revision: number; manifest: string; items: EncryptedObservation[] };

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const idPattern = /^[a-f0-9]{64}$/u;
const manifestPattern = /^manifest-[a-z0-9-]{1,55}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const maxBatch = 256;

function minorUnits(value: number) {
  const scaled = Math.round(value * 100);
  if (!Number.isSafeInteger(scaled) || scaled / 100 !== value) throw new Error("Unsupported minor-unit precision");
  return BigInt(scaled);
}

async function digest(value: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

function context(metadata: Context, recordId: string): RecordContext {
  return { ...metadata, purpose: "balance", recordId };
}

function validDate(value: string) {
  return datePattern.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function validate(receipt: Observation) {
  if (typeof receipt.receiptId !== "string" || !receipt.receiptId.length || receipt.receiptId.length > 256 ||
    typeof receipt.localDate !== "string" || !validDate(receipt.localDate) ||
    !Number.isFinite(Date.parse(receipt.occurredAt)) || !Number.isFinite(Date.parse(receipt.recordedAt)) ||
    !Number.isSafeInteger(receipt.sequence) || receipt.sequence < 0 || receipt.amountMinor < 0 ||
    (receipt.direction !== "income" && receipt.direction !== "expense")) throw new Error("Invalid balance observation");
  return receipt;
}

function checkUniqueReceipts(observations: readonly Observation[]) {
  if (new Set(observations.map(({ receiptId }) => receiptId)).size !== observations.length) {
    throw new Error("Duplicate balance receipt");
  }
}

// The caller supplies a stable batch ID and the revision from an isolated source
// head. Keep shard sizes bounded independently of overall ledger size.
export async function encryptObservations(key: Uint8Array<ArrayBuffer>, metadata: Context, batchId: string,
  previousManifestDigest: string | null, receipts: readonly SourceReceipt[]): Promise<ObservationBatch> {
  if (receipts.length > maxBatch) throw new Error("Invalid observation batch");
  const observations = receipts.map(receipt => validate({
    receiptId: receipt.id, localDate: receipt.date, occurredAt: receipt.occurredAt, recordedAt: receipt.recordedAt,
    sequence: receipt.sequence, direction: receipt.direction, amountMinor: minorUnits(receipt.amount),
    balanceMinor: minorUnits(receipt.balance),
  }));
  return sealObservations(key, metadata, batchId, previousManifestDigest, observations);
}

async function sealObservations(key: Uint8Array<ArrayBuffer>, metadata: Context, batchId: string,
  previousManifestDigest: string | null, observations: readonly Observation[]): Promise<ObservationBatch> {
  if (!manifestPattern.test(batchId) ||
      (previousManifestDigest !== null && !idPattern.test(previousManifestDigest))) {
    throw new Error("Invalid observation batch");
  }
  checkUniqueReceipts(observations);
  const items = await Promise.all(observations.map(async observation => {
    // An opaque identifier keeps the public inventory from linking receipt IDs
    // across batches or matching them against a separate plaintext export.
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    const payload = JSON.stringify({ ...observation, amountMinor: observation.amountMinor.toString(),
      balanceMinor: encodeBase64Url(encodeBalance(observation.balanceMinor)) });
    return { id, ciphertext: await seal(key, context(metadata, id), encoder.encode(payload)) };
  }));
  const hashes = await inventory(items);
  const manifest = await seal(key, context(metadata, batchId), encoder.encode(JSON.stringify({
    version: 2, previousManifestDigest, hashes,
  })));
  return { version: 2, keyEpoch: metadata.keyEpoch, revision: metadata.revision, manifest, items };
}

async function inventory(items: readonly EncryptedObservation[]) {
  const ids = new Set<string>();
  return Promise.all(items.map(async entry => {
    if (!idPattern.test(entry.id) || ids.has(entry.id) || typeof entry.ciphertext !== "string" ||
        entry.ciphertext.length > 8192) throw new Error("Invalid encrypted observation");
    ids.add(entry.id);
    return [entry.id, await digest(entry.ciphertext)];
  }));
}

export async function decryptObservations(key: Uint8Array<ArrayBuffer>, metadata: Context, batchId: string,
  previousManifestDigest: string | null, batch: ObservationBatch) {
  if (!manifestPattern.test(batchId) || (batch.version !== 1 && batch.version !== 2) ||
      batch.keyEpoch !== metadata.keyEpoch || batch.revision !== metadata.revision ||
      !Array.isArray(batch.items) || batch.items.length > maxBatch) throw new Error("Unexpected observation batch");
  const manifest = JSON.parse(decoder.decode(await open(key, context(metadata, batchId), batch.manifest)));
  if ((manifest.version ?? 1) !== batch.version || manifest.previousManifestDigest !== previousManifestDigest ||
      JSON.stringify(manifest.hashes) !== JSON.stringify(await inventory(batch.items))) throw new Error("Observation inventory mismatch");
  const observations = await Promise.all(batch.items.map(async entry => {
    const payload = JSON.parse(decoder.decode(await open(key, context(metadata, entry.id), entry.ciphertext)));
    if (typeof payload.amountMinor !== "string" || !/^(0|[1-9][0-9]{0,18})$/u.test(payload.amountMinor)) {
      throw new Error("Invalid amount");
    }
    const observation = validate({ ...payload, amountMinor: BigInt(payload.amountMinor),
      balanceMinor: decodeBalance(decodeBase64Url(payload.balanceMinor)) });
    if (batch.version === 1 && await digest(observation.receiptId) !== entry.id) throw new Error("Observation identifier mismatch");
    return observation;
  }));
  checkUniqueReceipts(observations);
  return { observations, manifestDigest: await digest(batch.manifest) };
}

// Project only after authenticating and opening the selected batch chain locally.
// A delayed receipt repairs the day it belongs to and any later carried values.
export function projectDailyBalances(observations: readonly Observation[], dates: readonly string[]) {
  if (dates.some(date => !validDate(date))) throw new Error("Invalid projection date");
  checkUniqueReceipts(observations);
  const ordered = observations.toSorted((a, b) => a.localDate.localeCompare(b.localDate) ||
    Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.sequence - b.sequence || a.receiptId.localeCompare(b.receiptId));
  let index = 0;
  return [...new Set(dates)].sort().map(date => {
    while (index < ordered.length && ordered[index].localDate <= date) index++;
    const latest = ordered[index - 1];
    return { date, balanceMinor: latest?.balanceMinor ?? null, observedOn: latest?.localDate ?? null };
  });
}

export async function rotateObservationBatch(
  from: { key: Uint8Array<ArrayBuffer>; metadata: Context; batchId: string; predecessor: string | null; batch: ObservationBatch },
  to: { key: Uint8Array<ArrayBuffer>; metadata: Context; batchId: string },
) {
  if (to.metadata.accountId !== from.metadata.accountId ||
      to.metadata.keyEpoch !== from.metadata.keyEpoch + 1 ||
      to.metadata.revision <= from.metadata.revision ||
      (from.key.length === to.key.length && from.key.every((byte, index) => byte === to.key[index]))) {
    throw new Error("Invalid balance key rotation");
  }
  const verified = await decryptObservations(from.key, from.metadata, from.batchId, from.predecessor, from.batch);
  return {
    predecessor: verified.manifestDigest,
    batch: await sealObservations(to.key, to.metadata, to.batchId, verified.manifestDigest, verified.observations),
  };
}
