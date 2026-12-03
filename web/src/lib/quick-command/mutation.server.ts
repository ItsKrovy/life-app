import {
  commitCoordinated, coordinatorRequest, readCoordinatedHead, RevisionConflict,
} from "@/lib/coordinator-client";
import { ProtocolError, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import type { CommandContext, QuickCommandOutcome } from "./types";

export async function loadReceipt(pathname: string, operationId: string) {
  const query = new URLSearchParams({ pathname, operationId });
  const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(`/receipt?${query}`);
  return receipt?.snapshot ?? null;
}

export type TrackingChange = { previousEnabled: boolean; enabled: boolean };
type MutationPlan = {
  payload?: Record<string, unknown>;
  message: string;
  data?: Record<string, unknown>;
  trackingChange?: TrackingChange;
};
type CommandMutation = QuickCommandOutcome & {
  fingerprint: string;
  source: CommandContext["source"];
  trackingChange?: TrackingChange;
};

export function commandMutationFromSnapshot(snapshot: Snapshot): CommandMutation | null {
  const entry = (snapshot.payload as { quickCommand?: CommandMutation } | null)?.quickCommand;
  // Some domain writers preserve extra envelope properties from the previous commit.
  return entry?.reply?.operationId === snapshot.operationId ? entry : null;
}

export async function mutateCommandDocument(
  pathname: string,
  code: string,
  context: CommandContext,
  plan: (payload: unknown, stamp: Date) => MutationPlan,
  initialPayload?: () => Record<string, unknown>,
): Promise<QuickCommandOutcome> {
  const { operationId, fingerprint, source } = context;
  async function accepted() {
    const snapshot = await loadReceipt(pathname, operationId);
    if (!snapshot) return null;
    const saved = commandMutationFromSnapshot(snapshot);
    if (saved?.fingerprint !== fingerprint)
      throw new ProtocolError(409, "Энэ үйлдлийн дугаар өөр хүсэлтэд ашиглагдсан байна.");
    return saved;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const head = await readCoordinatedHead(pathname);
    const replay = await accepted();
    if (replay) return replay;
    if (!head && !initialPayload)
      throw new ProtocolError(503, "Командын өгөгдөл хадгалахад бэлэн биш байна.");

    const payload = !head || head.deleted ? initialPayload?.() ?? null : head.payload;
    const stamp = new Date(Math.max(Date.now(), head ? Date.parse(head.updatedAt) + 1 : 0));
    const executedAt = stamp.toISOString();
    let next: MutationPlan | undefined;
    let rejection: ProtocolError | undefined;
    try {
      next = plan(payload, stamp);
    } catch (error) {
      if (!(error instanceof ProtocolError) || error.status >= 500) throw error;
      rejection = error;
    }

    // A state-dependent rejection or already-set request is also a durable outcome.
    // Saving its receipt under the domain CAS fences concurrent state changes and retries.
    const saved: CommandMutation = {
      fingerprint, source, status: rejection?.status ?? 200,
      reply: {
        version: 1, ok: !rejection, code, operationId, executedAt,
        message: rejection?.code ?? next!.message,
        ...(next?.data ? { data: next.data } : {}),
      },
      ...(next?.trackingChange ? { trackingChange: next.trackingChange } : {}),
    };
    try {
      await commitCoordinated({
        pathname, operationId, updatedAt: executedAt, source: "ui", deleted: false,
        expected: head ? { generation: head.generation, revision: head.revision } : null,
        payload: { ...(next?.payload ?? (payload as Record<string, unknown> | null)), quickCommand: saved },
      });
      return saved;
    } catch (error) {
      const committed = await accepted();
      if (committed) return committed;
      if (!(error instanceof RevisionConflict)) throw error;
    }
  }
  throw new ProtocolError(503, "Өгөгдөл зэрэг шинэчлэгдэж байна. Дахин оролдоно уу.");
}
