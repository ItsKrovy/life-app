import { openShadow, parseShadow, readWorkspace, sealShadow, shadowDigest, workspace, type Shadow } from "../shadow.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type Request = <T>(path: string, body?: object) => Promise<T>;
export type Review = (rows: [string, string | null][], instant: Date, receipts: unknown[],
  command?: string) => { evidence: string; payload: string; summary: string } | null;

async function openReceipts(account: string, key: Bytes, check: () => void, api: Request) {
  const seen = new Set<string>();
  const receipts: unknown[] = [];
  let after = 0;
  for (;;) {
    check();
    const { records, next } = await api<{ records: Shadow[]; next: number | null }>("shadow-sms?after=" + after);
    if (!Array.isArray(records) || records.length > 16 || (next !== null &&
        (!Number.isSafeInteger(next) || next <= after || records.length !== 16))) throw new Error("invalid_shadow");
    for (const record of records) {
      check();
      if (record.revision !== 1 || record.parts.length !== 1 || seen.has(record.operationId)) throw new Error("invalid_shadow");
      const bytes = await openShadow(key, account, { kind: "sms", recordId: "inbox", keyEpoch: 1 }, record);
      try {
        check();
        receipts.push(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        seen.add(record.operationId);
      } finally { bytes.fill(0); }
    }
    if (next === null) return receipts;
    after = next;
  }
}

// Serialize tabs. A pending envelope is immutable until its exact receipt and
// the corresponding stored revision have both been verified.
export async function verifyShadow(account: string, key: Bytes, check: () => void, api: Request, review?: Review,
  options: { command?: string; refreshOnly?: boolean } = {}) {
  const { command, refreshOnly } = options;
  const scope = "life:shadow-v1:" + account;
  const expected = { ...workspace, keyEpoch: 1 };
  return navigator.locks.request(scope, async () => {
    check();
    const stored = (slot: string) => {
      const text = localStorage.getItem(scope + slot);
      return text === null ? null : parseShadow(JSON.parse(text));
    };
    const inspect = async (head: Shadow, source?: Bytes) => {
      check();
      const bytes = await openShadow(key, account, expected, head);
      try {
        check();
        const rows = readWorkspace(bytes);
        const matches = !!source && bytes.length === source.length && bytes.every((b, i) => b === source[i]);
        return { matches, rows };
      } finally { bytes.fill(0); }
    };
    const fetchHead = async (revision?: number) => {
      check();
      const { head } = await api<{ head: Shadow | null }>("shadow" + (revision ? "?revision=" + revision : ""));
      check();
      if (head !== null) await inspect(head);
      if (revision && head?.revision !== revision) throw new Error("invalid_shadow");
      return head;
    };
    const commit = async (candidate: Shadow) => {
      await inspect(candidate);
      check();
      const receipt = await api<{ revision: number; digest: string }>("shadow", candidate);
      const digest = await shadowDigest(candidate);
      if (receipt.digest !== digest || receipt.revision !== candidate.revision ||
          await shadowDigest((await fetchHead(candidate.revision))!) !== digest) throw new Error("invalid_shadow");
      check();
      localStorage.setItem(scope + ":snapshot", JSON.stringify(candidate));
      localStorage.removeItem(scope + ":pending");
    };
    let pinned = stored(":snapshot");
    if (pinned) await inspect(pinned);
    const pending = stored(":pending");
    if (command) {
      // Preview only the verified local snapshot. A preview never commits a
      // pending write or sends command text, even when the owner is online.
      if (!review || !pinned || pending) throw new Error("shadow_required");
      const data = await inspect(pinned);
      const receipts = await openReceipts(account, key, check, api);
      check();
      const preview = review(data.rows, new Date(), receipts, command);
      if (!preview) throw new Error("shadow_required");
      return { revision: pinned.revision, summary: preview.summary };
    }
    if (pending && !refreshOnly) {
      const digest = pinned && await shadowDigest(pinned);
      if (await shadowDigest(pending) !== digest &&
          (pending.previous !== digest || pending.revision !== (pinned?.revision ?? 0) + 1)) throw new Error("invalid_shadow");
      await commit(pending);
      pinned = pending;
    }
    let head = await fetchHead();
    if (pinned) {
      let cursor = head;
      while (cursor && cursor.revision > pinned.revision) {
        const prior: Shadow = cursor.revision === pinned.revision + 1 ? pinned : (await fetchHead(cursor.revision - 1))!;
        if (await shadowDigest(prior) !== cursor.previous) throw new Error("invalid_shadow");
        cursor = prior;
      }
      if (!cursor || await shadowDigest(cursor) !== await shadowDigest(pinned)) throw new Error("invalid_shadow");
    }
    check();
    if (refreshOnly && (pending || !head)) return { revision: pinned?.revision ?? 0, summary: "" };
    if (head) localStorage.setItem(scope + ":snapshot", JSON.stringify(head));
    if (refreshOnly && head) {
      const { rows } = await inspect(head);
      const receipts = await openReceipts(account, key, check, api);
      check();
      const summary = review?.(rows, new Date(), receipts)?.summary ?? "";
      check();
      return { revision: head.revision, summary };
    }
    const response = await fetch("/api/security-v2/shadow-source", { cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(response.status === 401 ? "authentication_failed" : "shadow_unavailable");
    const source = new Uint8Array(await response.arrayBuffer());
    try {
      check();
      const original = readWorkspace(source);
      if (!head || !(await inspect(head, source)).matches) {
        const candidate = await sealShadow(key, account, { ...expected, revision: (head?.revision ?? 0) + 1,
          previous: head && await shadowDigest(head), operationId: crypto.randomUUID() }, source);
        if (!(await inspect(candidate, source)).matches) throw new Error("invalid_shadow");
        check();
        localStorage.setItem(scope + ":pending", JSON.stringify(candidate));
        await commit(candidate);
        head = candidate;
      }
      const verified = await inspect(head, source);
      if (!verified.matches) throw new Error("invalid_shadow");
      let summary = "";
      if (review) {
        const receipts = await openReceipts(account, key, check, api);
        check();
        const instant = new Date();
        const report = review(verified.rows, instant, receipts);
        if (report?.evidence !== review(original, instant, receipts)?.evidence) throw new Error("invalid_shadow");
        if (report !== null) {
          summary = report.summary;
          const bytes = new TextEncoder().encode(report.payload);
          try {
            check();
            const encrypted = await sealShadow(key, account, { ...expected, kind: "report", recordId: "weekly",
              revision: 1, previous: null, operationId: head.operationId }, bytes);
            check();
            localStorage.setItem(scope + ":report", JSON.stringify(encrypted));
          } finally { bytes.fill(0); }
        } else {
          check();
          localStorage.removeItem(scope + ":report");
        }
      }
      check();
      return { revision: head.revision, summary };
    } finally { source.fill(0); }
  });
}
