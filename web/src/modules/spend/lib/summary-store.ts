import { createModuleStore } from "@/lib/module-store";
import {
  emptyLifetimeCache,
  mergeLifetimeCache,
  normalizeLifetimeCache,
  type LifetimeCache,
} from "./lifetime-cache";
import { SPEND_SUMMARY_PATH } from "./paths";

export { SPEND_SUMMARY_PATH };

export const SUMMARY_LOCAL_KEY = "life:spend-summary-v1";

export const summaryStore = createModuleStore<LifetimeCache>({
  id: "spend-summary",
  title: "Зардлын товч мэдээлэл",
  blobPath: SPEND_SUMMARY_PATH,
  localKey: SUMMARY_LOCAL_KEY,
  defaultValue: emptyLifetimeCache,
  normalize: normalizeLifetimeCache,
  getUpdatedAt: (cache) => cache.generatedAt || undefined,
  merge: mergeLifetimeCache,
});
