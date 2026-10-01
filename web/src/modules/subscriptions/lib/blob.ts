import { projectSubscriptions } from "./projection";
import { loadDocument } from "@/lib/db/storage";
import { normalizeSubscriptionsData, type SubscriptionsData } from "./types";

export function subscriptionsFromPayload(payload: unknown): SubscriptionsData {
  return normalizeSubscriptionsData(
    payload && typeof payload === "object" && "data" in payload
      ? (payload as { data: unknown }).data
      : payload,
  );
}

export async function readSubscriptionsData() {
  const row = await loadDocument("subscriptions/data.json");
  return subscriptionsFromPayload(row?.payload);
}

export async function loadSubscriptionsData() {
  return projectSubscriptions(await readSubscriptionsData());
}
