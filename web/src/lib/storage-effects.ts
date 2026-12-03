import type { Snapshot } from "./storage-protocol";
import { coordinatorEnabled } from "./coordinator-client";
import { isPusherConfigured } from "./pusher";
import { publishDocumentChanged } from "./document-events";
import { spendDataFromDocument, loadSpendData } from "@/modules/spend/lib/spend-blob";
import { diffActionLogs } from "@/modules/spend/lib/action-log";
import { appendActionLogs } from "@/modules/spend/lib/action-log-blob";
import { expensesAddedSince, publishExpenseAdded } from "@/modules/spend/lib/realtime";
import { finishExpenseBillPayment } from "@/modules/subscriptions/lib/expense-payment.server";
import { trackingChangeFromSnapshot } from "@/lib/quick-command/tracking.server";
import { deliverTrackingReminder, publishTrackingChange } from "@/modules/life-inbox/lib/tracking.server";

export async function deliverStorageEffects(snapshot: Snapshot, previous: Snapshot | null, source?: string) {
  // A staging callback must never create entries in the legacy production store.
  if (!coordinatorEnabled()) throw new Error("Coordinator effects are not enabled");
  // An initial tombstone reserves a version on first read without changing user data.
  if (!previous && snapshot.deleted && source === "system") return;
  if (snapshot.pathname !== "spend/data.json" || snapshot.deleted) {
    if (isPusherConfigured() && !await publishDocumentChanged(snapshot.pathname, snapshot.operationId)) {
      throw new Error("Notification pending");
    }
    return;
  }
  const trackingChange = trackingChangeFromSnapshot(snapshot);
  if (trackingChange) await publishTrackingChange(trackingChange);
  await deliverTrackingReminder(snapshot);
  if (!await finishExpenseBillPayment(snapshot)) return;
  const before = spendDataFromDocument(previous?.payload);
  const after = spendDataFromDocument(snapshot.payload);
  const entries = diffActionLogs(before, after, {
    source: source === "sms" ? "sms" : source === "ui" ? "ui" : "system", at: snapshot.updatedAt,
  });
  // Existing union-by-ID append is idempotent, including after a lost callback response.
  await appendActionLogs(entries);
  if (isPusherConfigured()) {
    const current = await loadSpendData();
    const ids = new Set(expensesAddedSince(before, after).map(e => e.id));
    const added = current.expenses.filter(e => ids.has(e.id));
    // Publish current state, never a stale queued snapshot. Repeated events retain
    // expense IDs so existing mobile reconciliation cannot create another expense.
    if (added.length && !await publishExpenseAdded(current, { addedExpenses: added.slice(0, 20) })) {
      throw new Error("Notification pending");
    }
    if (!await publishDocumentChanged(snapshot.pathname, snapshot.operationId)) {
      throw new Error("Notification pending");
    }
  }
}
