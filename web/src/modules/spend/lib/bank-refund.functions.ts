import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import type { BankRefundChange } from "./bank-refund";
import { bankRefundError, runBankRefund } from "./bank-refund.server";

export const submitBankRefund = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: BankRefundChange) => input)
  .handler(async ({ data }) => {
    try {
      await runBankRefund(data);
      return { ok: true as const };
    } catch (cause) {
      return { ok: false as const, ...bankRefundError(cause) };
    }
  });
