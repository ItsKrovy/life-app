import { createModuleStore } from "@/lib/module-store";
import { defaultGrades, normalizeGrades } from "./types";
export const koreanStore = createModuleStore({ id: "korean", title: "Солонгос хэлний хичээл", blobPath: "korean/data.json", localKey: "life:korean-grades-v1", defaultValue: defaultGrades, normalize: normalizeGrades, getUpdatedAt: data => data.updatedAt });
