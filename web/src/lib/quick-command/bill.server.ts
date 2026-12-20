import { formatMoney } from "@/modules/spend/lib/format";
import { recordMatchedExpenseBillPayment } from "@/modules/subscriptions/lib/expense-payment.server";
import type { CommandContext, QuickCommandOutcome } from "./types";

export { parseBillName } from "./bill-input";
import { selectCommandBill } from "./bill-input";

export async function recordCommandBill(name: string, context: CommandContext): Promise<QuickCommandOutcome> {
  const { operationId, fingerprint } = context;
  const payment = await recordMatchedExpenseBillPayment({
    operationId, fingerprint,
    select(schedules, expenses) {
      return selectCommandBill(name, context.date, schedules, expenses);
    },
  });
  const { billName, billId, amount, date, dueDate, executedAt } = payment;
  const money = formatMoney(amount, "MNT", { precise: true });
  return { status: 200, reply: { version: 1, ok: true, code: "08", operationId, executedAt,
    message: `${billName} · ${money} төлөгдсөнөөр бүртгэгдлээ.`,
    data: { billId, amount, currency: "MNT", date, dueDate } } };
}
