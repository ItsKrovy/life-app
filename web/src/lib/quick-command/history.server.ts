import { commitCoordinated, readCoordinatedHead, RevisionConflict } from "@/lib/coordinator-client";
import { ProtocolError, QUICK_COMMAND_DATA_PATH, type Snapshot } from "@/lib/storage-protocol";
import { loadReceipt } from "./mutation.server";
import type { QuickCommandHistory, QuickCommandOutcome } from "./types";

export const COMMAND_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const HISTORY_LIMIT = 100;

type HistoryEntry = QuickCommandHistory & { fingerprint: string; outcome?: QuickCommandOutcome };

function entries(snapshot: Snapshot | null): HistoryEntry[] {
  return (snapshot?.payload as { data?: { entries?: HistoryEntry[] } } | null)?.data?.entries ?? [];
}

function retained(row: HistoryEntry, now: number) {
  return Date.parse(row.executedAt ?? row.submittedAt) >= now - COMMAND_MAX_AGE_MS;
}

export async function readCommandHistory(): Promise<QuickCommandHistory[]> {
  const now = Date.now();
  const head = await readCoordinatedHead(QUICK_COMMAND_DATA_PATH);
  return entries(head).filter(row => retained(row, now)).map(({ fingerprint: _fingerprint, outcome: _outcome, ...row }) => row);
}

async function receiptEntry(operationId: string, phase: "claim" | "finish") {
  const snapshot = await loadReceipt(QUICK_COMMAND_DATA_PATH, `quick-${phase}-${operationId}`);
  return entries(snapshot).find(row => row.operationId === operationId);
}

export async function writeCommandHistory(proposed: HistoryEntry): Promise<HistoryEntry> {
  const { operationId, fingerprint } = proposed;
  const finished = proposed.status !== "pending";
  const phase = finished ? "finish" : "claim";
  for (let attempt = 0; attempt < 5; attempt++) {
    const head = await readCoordinatedHead(QUICK_COMMAND_DATA_PATH);
    const rows = entries(head);
    const current = rows.find(row => row.operationId === operationId)
      ?? await receiptEntry(operationId, "finish")
      ?? await receiptEntry(operationId, "claim");
    if (current && current.fingerprint !== fingerprint) {
      throw new ProtocolError(409, "Энэ үйлдлийн дугаар өөр хүсэлтэд ашиглагдсан байна.");
    }
    if (current && (current.outcome || !finished)) return current;

    const now = Date.now();
    const updatedAt = new Date(Math.max(now, head ? Date.parse(head.updatedAt) + 1 : 0)).toISOString();
    const next = [proposed, ...rows.filter(row => row.operationId !== operationId && retained(row, now))].slice(0, HISTORY_LIMIT);
    try {
      await commitCoordinated({
        pathname: QUICK_COMMAND_DATA_PATH, operationId: `quick-${phase}-${operationId}`, deleted: false,
        source: "system", expected: head ? { generation: head.generation, revision: head.revision } : null,
        updatedAt, payload: { updatedAt, data: { entries: next } },
      });
      return proposed;
    } catch (error) {
      const accepted = await receiptEntry(operationId, phase);
      if (accepted) {
        if (accepted.fingerprint !== fingerprint)
          throw new ProtocolError(409, "Энэ үйлдлийн дугаар өөр хүсэлтэд ашиглагдсан байна.");
        return accepted;
      }
      if (!(error instanceof RevisionConflict)) throw error;
    }
  }
  throw new ProtocolError(503, "Командын түүх зэрэг шинэчлэгдэж байна. Дахин оролдоно уу.");
}
