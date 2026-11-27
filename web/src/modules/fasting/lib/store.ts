import {
  createModuleStore,
  getDocumentStorageStatus,
} from "@/lib/module-store";
import { saveJsonBlob } from "@/lib/blob.functions";
import { fetchFasting } from "./fasting.functions";
import {
  applyFastingAction,
  emptyFasting,
  normalizeFasting,
  type FastingAction,
  type FastingData,
  FASTING_PATH,
} from "./types";
// A monotonic foreground anchor avoids elapsed time jumping with a wall-clock edit.
let anchor: { at: number; monotonic: number; wall: number } | null = null;
export function anchoredNow() {
  return anchor ? anchor.at + performance.now() - anchor.monotonic : Date.now();
}
export function clockUncertain() {
  return (
    anchor !== null &&
    Math.abs(
      Date.now() - anchor.wall - (performance.now() - anchor.monotonic),
    ) > 60_000
  );
}
export const fastingStore = createModuleStore<FastingData>({
  id: "fasting",
  title: "Өндөр хоолны үе, зорилго, тэмдэглэл, тохируулга",
  blobPath: FASTING_PATH,
  localKey: "life:fasting-v1",
  defaultValue: emptyFasting,
  normalize: normalizeFasting,
  getUpdatedAt: (d) => d.updatedAt,
  afterSave: (accepted) => {
    try {
      const recorded = JSON.parse(
        localStorage.getItem("life:fasting-recorded-end") ?? "null",
      );
      if (
        recorded &&
        accepted.sessions.some(
          (s) => s.id === recorded.id && s.endedAt === recorded.endedAt,
        )
      )
        localStorage.removeItem("life:fasting-recorded-end");
    } catch {
      /* A malformed recovery cache must not fail a successful save. */
    }
  },
  transport: {
    status: getDocumentStorageStatus,
    load: async () => {
      const start = performance.now();
      const result = await fetchFasting();
      if (!result.ok) return result;
      anchor = {
        at: Date.parse(result.serverTime) + (performance.now() - start) / 2,
        monotonic: performance.now(),
        wall: Date.now(),
      };
      return {
        ok: true,
        envelope: { data: result.data, updatedAt: result.data.updatedAt },
        version: result.version,
      };
    },
    save: async (value, context) => {
      const result = await saveJsonBlob({
        data: { pathname: FASTING_PATH, value, context },
      });
      return result.ok
        ? { ...result, value: normalizeFasting(result.value) }
        : result;
    },
  },
});
export async function fastingAction(change: FastingAction) {
  const at = new Date(anchoredNow()).toISOString();
  const next = applyFastingAction(
    fastingStore.get(),
    change,
    at,
    Math.max(Date.now(), anchoredNow()),
  );
  // End survives choosing the cloud copy in the generic conflict dialog.
  if (change.action === "end")
    localStorage.setItem("life:fasting-recorded-end", JSON.stringify(change));
  fastingStore.set(next);
  await fastingStore.push();
  if (fastingStore.getStorage().status === "synced" && change.action === "end")
    localStorage.removeItem("life:fasting-recorded-end");
}
