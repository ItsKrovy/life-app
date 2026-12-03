import { createModuleStore } from "@/lib/module-store";
import { ELECTRICITY_DATA_PATH } from "@/lib/storage-protocol";
import { createDefaultElectricityData, normalizeElectricityData } from "./types";

export const electricityStore = createModuleStore({
  id: "electricity",
  title: "Цахилгааны хэрэглээ",
  blobPath: ELECTRICITY_DATA_PATH,
  localKey: "life:electricity-v1",
  defaultValue: createDefaultElectricityData,
  normalize: normalizeElectricityData,
  getUpdatedAt: data => data.updatedAt,
});
