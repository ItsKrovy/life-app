import { emptyWorkspace, openShadow, parseShadow, privateWorkspace, readWorkspace, sealShadow, shadowDigest, workspace, workspaceScope, type Shadow } from "../shadow.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type Rows = [string, string | null][];
type Result = { revision: number; summary: string; reportSummary?: string; draft?: Shadow; independent?: boolean };
type Request = <T>(path: string, body?: object) => Promise<T>;
export type Review = (rows: Rows, instant: Date, receipts: unknown[],
  command?: string, save?: { inbox: string[] }) => { evidence: string; payload: string; summary: string; reportSummary?: string; rows?: Rows } | null;

// The owner initiates this from the unlocked portal. No original JSON or keys
// are persisted locally. A lost response can be resolved by reopening the head.
export async function importWorkspace(account: string, key: Bytes, check: () => void, api: Request, review: Review) {
  const scope = "life:shadow-v1:" + account;
  return navigator.locks.request(scope, async () => {
    check();
    if (localStorage.getItem(scope + ":snapshot") || localStorage.getItem(scope + ":pending"))
      throw new Error("import_stale");
    const initial = await api<{ head: Shadow | null; privateOnly: boolean }>("shadow");
    check();
    if (initial.privateOnly !== true || initial.head !== null) throw new Error("import_stale");
    const { rows, lease, stamp } = await api<{ rows: Rows; lease: string; stamp: string }>("vault-import", { accountId: account });
    check();
    if (!/^[a-f0-9]{64}$/u.test(stamp) || typeof lease !== "string") throw new Error("invalid_shadow");
    const bytes = new TextEncoder().encode(JSON.stringify(rows));
    const expected = { ...privateWorkspace, keyEpoch: 1 };
    async function compare(record: Shadow) {
      check();
      const opened = await openShadow(key, account, expected, record);
      try {
        check();
        if (record.revision !== 1 || bytes.length !== opened.length || !bytes.every((b, i) => b === opened[i]))
          throw new Error("invalid_shadow");
      } finally { opened.fill(0); }
    }
    try {
      if (!review(readWorkspace(bytes), new Date(), [])) throw new Error("invalid_shadow");
      check();
      const envelope = await sealShadow(key, account, { ...expected, revision: 1, previous: null,
        operationId: crypto.randomUUID() }, bytes);
      await compare(envelope);
      const digest = await shadowDigest(envelope);
      check();
      const receipt = await api<{ revision: number; digest: string }>("vault-import/commit",
        { accountId: account, lease, stamp, envelope });
      check();
      if (receipt.revision !== 1 || receipt.digest !== digest) throw new Error("invalid_shadow");
      const saved = await api<{ head: Shadow; privateOnly: boolean }>("shadow?revision=1");
      if (saved.privateOnly !== true || !saved.head || await shadowDigest(saved.head) !== digest)
        throw new Error("invalid_shadow");
      await compare(saved.head);
      check();
      localStorage.setItem(scope + ":snapshot", JSON.stringify(saved.head));
      return rows.filter(([, text]) => text !== null).length;
    } finally { bytes.fill(0); }
  });
}

async function openReceipts(account: string, key: Bytes, check: () => void, api: Request, rows: Rows) {
  const summary = rows.find(([path]) => path === "spend/summary.json")?.[1];
  const saved = summary && JSON.parse(summary)?.vaultInbox;
  if (saved != null && !Array.isArray(saved)) throw new Error("invalid_shadow");
  const inbox: string[] = [];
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
        const receipt = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        // Bank rows already covered by the authenticated digest prefix must
        // never be re-applied after an edit or archive. Unlinked utility
        // balances can be reconciled later using the original receive time.
        if (!saved || inbox.length >= saved.length || receipt?.kind === "electricity") receipts.push(receipt);
        const digest = await shadowDigest(record);
        if (saved && inbox.length < saved.length && saved[inbox.length] !== digest) throw new Error("invalid_shadow");
        inbox.push(digest);
        seen.add(record.operationId);
      } finally { bytes.fill(0); }
    }
    if (next === null) {
      if (saved && saved.length > inbox.length) throw new Error("invalid_shadow");
      return { receipts, inbox };
    }
    after = next;
  }
}

// Serialize tabs. A pending envelope is immutable until its exact receipt and
// the corresponding stored revision have both been verified.
export async function verifyShadow(account: string, key: Bytes, check: () => void, api: Request, review?: Review,
  options: { requirePrivate?: boolean; command?: string; refreshOnly?: boolean; draft?: Shadow } = {}): Promise<Result> {
  const { command, refreshOnly, draft } = options;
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
      if (options.requirePrivate && head.recordId !== privateWorkspace.recordId) throw new Error("invalid_shadow");
      const bytes = await openShadow(key, account, { ...workspaceScope(head.recordId), keyEpoch: 1 }, head);
      try {
        check();
        const rows = readWorkspace(bytes);
        const matches = !!source && bytes.length === source.length && bytes.every((b, i) => b === source[i]);
        return { matches, rows };
      } finally { bytes.fill(0); }
    };
    let privateOnly = false;
    const fetchHead = async (revision?: number) => {
      check();
      const { head, privateOnly: sealed } = await api<{ head: Shadow | null; privateOnly?: boolean }>("shadow" + (revision ? "?revision=" + revision : ""));
      check();
      if (options.requirePrivate && sealed !== true) throw new Error("invalid_shadow");
      if (!revision) privateOnly = sealed === true;
      if (privateOnly && head && head.recordId !== privateWorkspace.recordId) throw new Error("invalid_shadow");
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
      if (candidate.recordId === privateWorkspace.recordId) localStorage.removeItem(scope + ":report");
    };
    let pinned = stored(":snapshot");
    if (pinned) await inspect(pinned);
    const pending = stored(":pending");
    if (draft || command !== undefined) {
      if (!review || !pinned || refreshOnly) throw new Error("shadow_required");
      if (pending) throw new Error("shadow_pending");
      const previous = await shadowDigest(pinned);
      if (draft) {
        if (draft.recordId !== privateWorkspace.recordId || draft.previous !== previous ||
            draft.revision !== pinned.revision + 1) throw new Error("shadow_stale");
        await inspect(draft);
        check();
        localStorage.setItem(scope + ":pending", JSON.stringify(draft));
        await commit(draft);
        return { revision: draft.revision, summary: "", independent: true };
      }
      // Seal the exact preview in memory. Confirmation never re-runs a command,
      // reselects a payment or regenerates IDs after a lost response.
      const { rows } = await inspect(pinned);
      const { receipts, inbox } = await openReceipts(account, key, check, api, rows);
      check();
      const instant = new Date();
      const preview = review(rows, instant, receipts, command, { inbox });
      if (!preview) throw new Error("shadow_required");
      const result = { revision: pinned.revision, summary: preview.summary, reportSummary: preview.reportSummary };
      if (!preview.rows) return result;
      const bytes = new TextEncoder().encode(JSON.stringify(preview.rows));
      try {
        check();
        const candidate = await sealShadow(key, account, { ...privateWorkspace, keyEpoch: 1, previous,
          revision: pinned.revision + 1, operationId: crypto.randomUUID() }, bytes);
        const opened = await inspect(candidate, bytes);
        if (!opened.matches) throw new Error("invalid_shadow");
        check();
        return { ...result, draft: candidate };
      } finally { bytes.fill(0); }
    }
    if (pending && !refreshOnly) {
      if (pinned?.recordId === privateWorkspace.recordId && pending.recordId !== pinned.recordId) throw new Error("invalid_shadow");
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
        if (await shadowDigest(prior) !== cursor.previous ||
            (prior.recordId === privateWorkspace.recordId && cursor.recordId !== prior.recordId)) throw new Error("invalid_shadow");
        cursor = prior;
      }
      if (!cursor || await shadowDigest(cursor) !== await shadowDigest(pinned)) throw new Error("invalid_shadow");
    }
    check();
    if (refreshOnly && (pending || !head)) return { revision: pinned?.revision ?? 0, summary: "" };
    if (head) localStorage.setItem(scope + ":snapshot", JSON.stringify(head));
    if (head && (refreshOnly || head.recordId === privateWorkspace.recordId)) {
      const { rows } = await inspect(head);
      const { receipts } = await openReceipts(account, key, check, api, rows);
      check();
      const view = review?.(rows, new Date(), receipts);
      check();
      if (head.recordId === privateWorkspace.recordId) localStorage.removeItem(scope + ":report");
      return { revision: head.revision, summary: view?.summary ?? "", reportSummary: view?.reportSummary, independent: head.recordId === privateWorkspace.recordId };
    }
    if (privateOnly) {
      const bytes = emptyWorkspace(new Date());
      try {
        const candidate = await sealShadow(key, account, { ...privateWorkspace, keyEpoch: 1, previous: null,
          revision: 1, operationId: crypto.randomUUID() }, bytes);
        if (!(await inspect(candidate, bytes)).matches) throw new Error("invalid_shadow");
        check();
        localStorage.setItem(scope + ":pending", JSON.stringify(candidate));
        await commit(candidate);
        return { revision: 1, summary: "", independent: true };
      } finally { bytes.fill(0); }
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
        const { receipts } = await openReceipts(account, key, check, api, verified.rows);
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
