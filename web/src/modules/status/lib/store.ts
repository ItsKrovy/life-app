import { createModuleStore } from "@/lib/module-store";
import { defaultSchedule, normalizeSchedule } from "./schedule";
export const statusStore = createModuleStore({
  id: "status", title: "Халаагуурын хуваарь", blobPath: "status/data.json", localKey: "life:status-v1",
  defaultValue: defaultSchedule, normalize: normalizeSchedule, getUpdatedAt: (value) => value.updatedAt,
});
