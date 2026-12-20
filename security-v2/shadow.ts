import { open, parseEnvelope, seal, type RecordContext } from "./vault.ts";
import emptySpend from "./empty-spend.json" with { type: "json" };
import paths from "./shadow-paths.json" with { type: "json" };

type Bytes = Uint8Array<ArrayBuffer>;
type Kind = "workspace" | "snapshot" | "base" | "pending" | "sms" | "report";
export type Header = {
  version: 1; kind: Kind; recordId: string; keyEpoch: number; revision: number;
  operationId: string; previous: string | null; batchId: string;
};
export type Shadow = Header & { parts: string[] };
export const workspace = { kind: "workspace", recordId: "life" } as const;
// This authenticated record ID makes older mirror-only clients fail closed.
// A private revision can never be replaced by a fresh import from documents.
export const privateWorkspace = { ...workspace, recordId: "life-private" } as const;
export function workspaceScope(recordId: string) {
  if (recordId === workspace.recordId) return workspace;
  if (recordId === privateWorkspace.recordId) return privateWorkspace;
  throw new Error("invalid_shadow");
}
export function emptyWorkspace(instant: Date) {
  const updatedAt = instant.toISOString();
  const data = { ...emptySpend, updatedAt, budget: { ...emptySpend.budget, updatedAt } };
  const spend = JSON.stringify({ updatedAt, data });
  return new TextEncoder().encode(JSON.stringify(paths.map(path => [path, path === "spend/data.json" ? spend : null])));
}
export const shadowPaths: readonly string[] = Object.freeze(paths);
const utf8 = new TextEncoder();
const chunk = 65_536;
const maxParts = 64;
export const maxShadowBytes = chunk * maxParts;
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const hash = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))));
const invalid = () => new Error("invalid_shadow");
const counter = (n: number) => Number.isInteger(n) && n > 0 && n <= 2_147_483_647;
const matches = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value);

function checkHeader(h: Header) {
  if (h.version !== 1 || !["workspace", "snapshot", "base", "pending", "sms", "report"].includes(h.kind) ||
      !matches(h.recordId, /^[a-z0-9-]{1,64}$/u) || !counter(h.keyEpoch) || !counter(h.revision) ||
      !matches(h.operationId, /^[a-zA-Z0-9_-]{16,100}$/u) || !matches(h.batchId, /^[a-f0-9]{32}$/u) ||
      !(h.revision === 1 ? h.previous === null : matches(h.previous, /^[a-f0-9]{64}$/u))) throw invalid();
}

// The random batch ID separates even two attempted encryptions of the same
// operation. Index and count bind the complete ordered set under each GCM tag.
async function context(accountId: string, h: Header, index: number, count: number): Promise<RecordContext> {
  const recordId = await hash(["life-shadow", h.version, h.kind, h.recordId, h.operationId, h.previous ?? "-",
    h.batchId, index, count].join("\n"));
  return { purpose: "document", accountId, recordId, keyEpoch: h.keyEpoch, revision: h.revision };
}

export function parseShadow(value: unknown): Shadow {
  const h = value as Shadow;
  if (!h || Object.keys(h).sort().join(",") !== "batchId,keyEpoch,kind,operationId,parts,previous,recordId,revision,version" ||
      !Array.isArray(h.parts) || !h.parts.length || h.parts.length > maxParts) throw invalid();
  checkHeader(h);
  const ivs = new Set<string>();
  for (const [i, part] of h.parts.entries()) {
    const { ciphertext } = parseEnvelope(part);
    const iv = part.split(".")[1];
    if (ivs.has(iv) || ciphertext.length <= 16 || (i < h.parts.length - 1 && ciphertext.length !== chunk + 16)) throw invalid();
    ivs.add(iv);
  }
  return h;
}

export const shadowDigest = (h: Shadow) => hash(h.parts.join("\n"));

export async function sealShadow(key: Bytes, account: string, input: Omit<Header, "version" | "batchId">, bytes: Bytes): Promise<Shadow> {
  if (!bytes.length || bytes.length > maxShadowBytes) throw invalid();
  const header: Header = { ...input, version: 1, batchId: hex(crypto.getRandomValues(new Uint8Array(16))) };
  checkHeader(header);
  const count = Math.ceil(bytes.length / chunk);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(await seal(key, await context(account, header, i, count), bytes.subarray(i * chunk, (i + 1) * chunk)));
  }
  return { ...header, parts };
}

export async function openShadow(key: Bytes, account: string, expected: Pick<Header, "kind" | "recordId" | "keyEpoch">,
  input: unknown): Promise<Bytes> {
  const h = parseShadow(input);
  if (h.kind !== expected.kind || h.recordId !== expected.recordId || h.keyEpoch !== expected.keyEpoch) throw invalid();
  const output = new Uint8Array((h.parts.length - 1) * chunk + parseEnvelope(h.parts.at(-1)!).ciphertext.length - 16);
  try {
    for (const [i, part] of h.parts.entries()) {
      const bytes = await open(key, await context(account, h, i, h.parts.length), part);
      try { output.set(bytes, i * chunk); } finally { bytes.fill(0); }
    }
    return output;
  } catch (error) {
    output.fill(0);
    throw error;
  }
}

// Raw JSON text avoids round-tripping PostgreSQL numeric values through JS.
// Each absent document has an explicit null slot, including after a deletion.
export function readWorkspace(bytes: Bytes): [string, string | null][] {
  const entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!Array.isArray(entries) || entries.length !== paths.length) throw invalid();
  for (const [index, row] of entries.entries()) {
    if (!Array.isArray(row) || row.length !== 2 || row[0] !== paths[index] ||
        (row[1] !== null && typeof row[1] !== "string")) throw invalid();
    if (row[1] !== null) JSON.parse(row[1]);
  }
  return entries;
}
