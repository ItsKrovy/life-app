import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import type { FinanceChange } from "./finance-allocation";
import { financeError, runFinanceChange } from "./finance-allocation.server";

export const submitFinanceChange = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: FinanceChange) => input)
  .handler(async ({ data }) => {
    try { return await runFinanceChange(data); }
    catch (cause) {
      const { status, error } = financeError(cause);
      return { ok: false as const, status, error };
    }
  });
