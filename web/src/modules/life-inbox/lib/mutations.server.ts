import { enableTrackingFromInbox } from "@/lib/quick-command/engine.server";
import { ProtocolError } from "@/lib/storage-protocol";
import { findInboxMessage, saveInboxReminder, setInboxReadState } from "./inbox.server";
import type { LifeInboxMutation, LifeInboxReply } from "./types";
import { isOperationId } from "./validation.server";

export function inboxError(error: unknown): { reply: LifeInboxReply; status: number } {
  return error instanceof ProtocolError
    ? { reply: { version: 1, ok: false, message: error.code }, status: error.status }
    : { reply: { version: 1, ok: false, message: "Life Inbox түр боломжгүй байна. Дахин оролдоно уу." }, status: 503 };
}

export async function applyLifeInboxMutation(
  mutation: LifeInboxMutation,
  source: "android-inbox" | "web-inbox",
): Promise<{ reply: LifeInboxReply; status: number }> {
  try {
    switch (mutation.kind) {
      case "read":
        await setInboxReadState(mutation.messageId, mutation.read);
        break;
      case "reminder":
        await saveInboxReminder({ enabled: mutation.enabled, hours: mutation.hours });
        break;
      case "action": {
        const message = await findInboxMessage(mutation.messageId);
        const pause = message.metadata?.pauseOperationId;
        if (message.module !== "spend" || !message.actions?.some(action => action.id === mutation.action) || !isOperationId(pause)) {
          throw new ProtocolError(403, "Энэ мессежийн үйлдлийг хийх боломжгүй байна.");
        }
        const { status, reply } = await enableTrackingFromInbox(mutation.operationId, source, pause);
        return { status, reply: { version: 1, ok: reply.ok, message: reply.message } };
      }
    }
    return { status: 200, reply: { version: 1, ok: true } };
  } catch (error) {
    return inboxError(error);
  }
}
