import {
  commitCoordinated, coordinatorEnabled, coordinatorRequest, readCoordinatedHead, RevisionConflict,
} from "@/lib/coordinator-client";
import { hash, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "@/modules/spend/lib/spend-blob";
import { trackingStateFromPayload } from "@/modules/spend/lib/tracking-state";
import { isTrackingEnabled } from "@/modules/spend/types";
import { createSystemMessage, editInbox, readInboxData } from "./inbox.server";
import type { SystemMessageAction } from "./types";
import { isCanonicalInstant, isOperationId } from "./validation.server";

const hourMs = 60 * 60_000;
const spendLink = { id: "open-module", label: "Зарлагын хэсгийг нээх", module: "spend" } as const;
const enableAction = { id: "enable-tracking", label: "Бүртгэлийг асаах" } as const;

export function publishTrackingChange(change: {
  operationId: string;
  effectiveAt: string;
  previousEnabled: boolean;
  enabled: boolean;
  source: "android-notification" | "android-inbox" | "web-inbox";
}) {
  const { operationId, effectiveAt, previousEnabled, enabled, source } = change;
  const sourceName = source === "android-notification" ? "Android Quick Command" : "Life Inbox";
  return createSystemMessage({
    type: "expense-tracking-changed",
    module: "spend",
    title: enabled ? "Зарлагын бүртгэл аслаа" : "Зарлагын бүртгэл унтарлаа",
    body: `${sourceName}-оос зарлагын бүртгэлийг ${enabled ? "асаалаа" : "унтраалаа"}.`,
    severity: enabled ? "success" : "warning",
    createdAt: effectiveAt,
    operationId,
    source,
    actions: enabled ? [spendLink] : [enableAction, spendLink],
    metadata: { effectiveAt, previousEnabled, enabled, ...(!enabled && { pauseOperationId: operationId }) },
  });
}

type ReminderIntent = {
  operationId: string;
  pauseOperationId: string | null;
  disabledSince: string;
};

function matchingPause(head: Snapshot | null, generation: string, pauseOperationId: string | null) {
  return head?.generation === generation && !head.deleted && !isTrackingEnabled(spendDataFromDocument(head.payload).settings) &&
    (trackingStateFromPayload(head.payload)?.operationId ?? null) === pauseOperationId;
}

/** Evaluate opt-in conditions on the daily schedule, with one reminder per uninterrupted pause. */
export async function queueTrackingReminder(now = new Date()) {
  if (!coordinatorEnabled()) return "unavailable";
  const inbox = await readInboxData();
  if (!inbox.reminder.enabled) return "off";

  for (let attempt = 0; attempt < 4; attempt++) {
    const head = await readCoordinatedHead(SPEND_BLOB_PATH);
    if (!head || head.deleted || isTrackingEnabled(spendDataFromDocument(head.payload).settings)) return "tracking-enabled";
    const state = trackingStateFromPayload(head.payload);
    const initial = inbox.initialPause?.generation === head.generation ? inbox.initialPause : undefined;
    if (!state && !initial) {
      // On first deployment, older data may already be paused without a reliable pause timestamp.
      await editInbox(now, data => ({
        ...(data.reminder.enabled && data.initialPause?.generation !== head.generation && {
          next: { ...data, initialPause: { generation: head.generation, observedAt: now.toISOString() } },
        }),
        value: null,
      }));
      return "observing-legacy-pause";
    }
    const disabledSince = state?.effectiveAt ?? initial?.observedAt;
    if (!disabledSince) return "waiting";
    const hoursElapsed = Math.floor((now.getTime() - Date.parse(disabledSince)) / hourMs);
    if (hoursElapsed < inbox.reminder.hours) return "waiting";

    const operationId = (await hash(["life-inbox-tracking-reminder", state?.operationId ?? head.generation])).slice(0, 32);
    async function resumeQueuedReminder() {
      const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
        `/receipt?pathname=${encodeURIComponent(SPEND_BLOB_PATH)}&operationId=${operationId}`,
      );
      // Preferences can change between reservation and delivery. Reconsider a withheld
      // intent after opt-in or when a longer threshold is reached, using the same dedup ID.
      if (receipt && !inbox.messages.some(message => message.operationId === operationId && message.type === "expense-tracking-reminder")) {
        await deliverTrackingReminder(receipt.snapshot, now);
      }
      return Boolean(receipt);
    }
    if (await resumeQueuedReminder()) return "already-queued";
    const intent: ReminderIntent = { operationId, pauseOperationId: state?.operationId ?? null, disabledSince };
    try {
      // Use the same Spend CAS as Enable. A concurrent Enable wins or follows this commit in order.
      await commitCoordinated({
        pathname: SPEND_BLOB_PATH,
        expected: { generation: head.generation, revision: head.revision },
        operationId,
        updatedAt: new Date(Math.max(now.getTime(), Date.parse(head.updatedAt) + 1)).toISOString(),
        payload: { ...(head.payload as object), lifeInboxReminder: intent },
        deleted: false,
        source: "system",
      });
      return "queued";
    } catch (error) {
      if (!(error instanceof RevisionConflict)) {
        if (await resumeQueuedReminder()) return "already-queued";
        throw error;
      }
    }
  }
  throw new RevisionConflict();
}

export async function deliverTrackingReminder(snapshot: Snapshot, now = new Date()) {
  const intent = (snapshot.payload as { lifeInboxReminder?: ReminderIntent } | null)?.lifeInboxReminder;
  if (!intent || intent.operationId !== snapshot.operationId ||
      (intent.pauseOperationId !== null && !isOperationId(intent.pauseOperationId)) ||
      !isCanonicalInstant(intent.disabledSince)) return;
  const current = await readCoordinatedHead(SPEND_BLOB_PATH);
  const hoursElapsed = Math.floor((now.getTime() - Date.parse(intent.disabledSince)) / hourMs);
  if (!matchingPause(current, snapshot.generation, intent.pauseOperationId)) return;

  const actions: SystemMessageAction[] = isOperationId(intent.pauseOperationId) ? [enableAction, spendLink] : [spendLink];
  await createSystemMessage({
    type: "expense-tracking-reminder",
    module: "spend",
    title: "Зарлагын бүртгэл унтарсан хэвээр байна",
    body: `Зарлагын бүртгэл ${hoursElapsed} цагийн турш унтарсан байна.`,
    severity: "warning",
    operationId: intent.operationId,
    source: "tracking-reminder",
    actions,
    metadata: { effectiveAt: intent.disabledSince, hoursElapsed, pauseOperationId: intent.pauseOperationId },
  }, now, ({ reminder }) => reminder.enabled && hoursElapsed >= reminder.hours);
}
