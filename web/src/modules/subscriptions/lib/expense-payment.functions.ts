import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { coordinatorEnabled } from "@/lib/coordinator-client";
import { ProtocolError } from "@/lib/storage-protocol";
import { saveExpenseBillPayment, type ExpensePaymentChange } from "./expense-payment.server";

export const submitExpenseBillPayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: ExpensePaymentChange) => input)
  .handler(async ({ data }) => {
    // Only an explicitly non-coordinated deployment uses the existing module stores.
    if (!coordinatorEnabled()) return { status: "legacy" as const };
    try {
      const operationId = await saveExpenseBillPayment(data);
      return { status: "saved" as const, operationId };
    } catch (error) {
      return { status: error instanceof ProtocolError && error.status < 500 ? "rejected" as const : "retry" as const };
    }
  });
