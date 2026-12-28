import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { refreshFromPhone } from "./refresh-balance.server";

export type { RefreshBalanceResult } from "./refresh-balance.server";

export const requestBalanceRefresh = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { sender?: string } | undefined) => ({
    sender: typeof data?.sender === "string" ? data.sender.trim() : "",
  }))
  .handler(({ data }) => refreshFromPhone(data.sender));
