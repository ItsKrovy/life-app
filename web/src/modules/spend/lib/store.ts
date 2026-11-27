import { createModuleStore } from "@/lib/module-store";
import { normalizeAppData } from "@/modules/spend/lib/appData";
import { mergeAppData } from "@/modules/spend/lib/merge";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { createDefaultAppData, type AppData } from "@/modules/spend/types";

export { SPEND_BLOB_PATH };

export const spendStore = createModuleStore<AppData>({
  id: "spend",
  title: "Зарлага",
  blobPath: SPEND_BLOB_PATH,
  localKey: "life:spend-v1",
  defaultValue: createDefaultAppData,
  normalize: normalizeAppData,
  getUpdatedAt: (data) => data.updatedAt,
  legacyLocalKeys: ["finance-app:app-data"],
  merge: mergeAppData,
});
