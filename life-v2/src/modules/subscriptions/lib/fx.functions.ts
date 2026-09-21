import { projectSubscriptions } from "./projection";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { normalizeSubscriptionsData, type SubscriptionsData } from "./types";
export const estimateBills = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SubscriptionsData) => normalizeSubscriptionsData(data))
  .handler(async ({ data }) => projectSubscriptions(data));
