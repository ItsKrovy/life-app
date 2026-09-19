import { createModuleStore } from "@/lib/module-store";
import {
  createDefaultSubscriptionsData,
  normalizeSubscriptionsData,
  type SubscriptionsData,
} from "./types";
export const subscriptionsStore = createModuleStore<SubscriptionsData>({
  id: "subscriptions",
  title: "Bills & subscriptions",
  blobPath: "subscriptions/data.json",
  localKey: "life:subscriptions-v1",
  defaultValue: createDefaultSubscriptionsData,
  normalize: normalizeSubscriptionsData,
  getUpdatedAt: (data) => data.updatedAt,
});
