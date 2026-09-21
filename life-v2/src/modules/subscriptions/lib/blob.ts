import { projectSubscriptions } from "./projection";
import { loadDocument } from "@/lib/db/storage";
import { normalizeSubscriptionsData } from "./types";
export async function loadSubscriptionsData() {
  const row = await loadDocument("subscriptions/data.json");
  const payload = row?.payload;
  return projectSubscriptions(
    normalizeSubscriptionsData(
      payload && typeof payload === "object" && "data" in payload
        ? payload.data
        : payload,
    ),
  );
}
