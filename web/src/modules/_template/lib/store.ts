import { createModuleStore } from "@/lib/module-store";
import {
  createDefaultTemplateData,
  normalizeTemplateData,
  type TemplateData,
} from "./types";

/** Rename the path to `<id>/data.json` when you copy this folder. */
export const templateStore = createModuleStore<TemplateData>({
  id: "template",
  title: "Template",
  blobPath: "template/data.json",
  localKey: "life:template-v1",
  defaultValue: createDefaultTemplateData,
  normalize: normalizeTemplateData,
  getUpdatedAt: (data) => data.updatedAt,
});
