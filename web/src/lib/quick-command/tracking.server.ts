import { ProtocolError, type Snapshot } from "@/lib/storage-protocol";
import { unpackSpendWrite } from "@/modules/spend/lib/expense-create.server";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { trackingStateFromPayload } from "@/modules/spend/lib/tracking-state";
import { isTrackingEnabled } from "@/modules/spend/types";
import { commandMutationFromSnapshot, mutateCommandDocument } from "./mutation.server";
import type { CommandContext } from "./types";

export function setExpenseTracking(enabled: boolean, context: CommandContext) {
  return mutateCommandDocument(SPEND_BLOB_PATH, enabled ? "11" : "12", context, (payload, stamp) => {
    const { current, envelope, raw } = unpackSpendWrite(payload);
    const previousEnabled = isTrackingEnabled(current.settings);
    if (context.pauseOperationId && (previousEnabled ||
        trackingStateFromPayload(payload)?.operationId !== context.pauseOperationId)) {
      throw new ProtocolError(409, "Зардлын бүртгэлийн төлөв өөрчлөгдсөн байна.");
    }
    const data = { previousEnabled, enabled, changed: previousEnabled !== enabled };
    if (!data.changed) {
      return { data, message: enabled ? "Зарлагын бүртгэл аль хэдийн асаалттай." : "Зарлагын бүртгэл аль хэдийн унтраалттай." };
    }
    const updatedAt = stamp.toISOString();
    return {
      payload: { ...envelope, updatedAt, data: { ...raw, updatedAt,
        settings: { ...current.settings, ...(raw.settings as object), trackingEnabled: enabled } } },
      message: enabled ? "Зарлагын бүртгэл идэвхжлээ." : "Зарлагын бүртгэл унтарлаа.",
      trackingChange: { previousEnabled, enabled },
      data,
    };
  });
}

export function trackingChangeFromSnapshot(snapshot: Snapshot) {
  if (snapshot.pathname !== SPEND_BLOB_PATH || snapshot.deleted) return null;
  const mutation = commandMutationFromSnapshot(snapshot);
  const change = mutation?.trackingChange;
  if (!change || change.previousEnabled === change.enabled || !mutation.reply.ok) return null;
  const state = trackingStateFromPayload(snapshot.payload);
  return { ...change, operationId: snapshot.operationId, source: mutation.source,
    effectiveAt: state?.operationId === snapshot.operationId ? state.effectiveAt : snapshot.updatedAt };
}
