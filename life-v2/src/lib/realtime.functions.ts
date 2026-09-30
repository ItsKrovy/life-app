import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "./auth-middleware";
import { realtimePublicConfig } from "@/modules/spend/lib/realtime";

// Configuration only: no storage reads or health probes.
export const getRealtimeConfig = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => realtimePublicConfig());
