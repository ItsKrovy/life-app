import { createModuleStore } from "@/lib/module-store";
import { AI_DATA_PATH, emptyAiData, normalizeAiData, type AiData } from "./types";

export const aiStore = createModuleStore<AiData>({
  id: "ai",
  title: "AI",
  blobPath: AI_DATA_PATH,
  localKey: "life:ai-v1",
  defaultValue: emptyAiData,
  normalize: normalizeAiData,
  getUpdatedAt: data => data.overview?.createdAt,
});
