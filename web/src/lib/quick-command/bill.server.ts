import { ProtocolError } from "@/lib/storage-protocol";
import { normalizeRemark } from "@/modules/spend/lib/categories";
import { formatMoney } from "@/modules/spend/lib/format";
import { billAmount, daysUntil } from "@/modules/subscriptions/lib/calc";
import { recordMatchedExpenseBillPayment } from "@/modules/subscriptions/lib/expense-payment.server";
import type { CommandContext, QuickCommandOutcome } from "./types";

export function parseBillName(args: string) {
  const name = normalizeRemark(args);
  if (!name) throw new ProtocolError(400, "Төлбөрийн нэрийг оруулна уу. Жишээ нь 08 Starlink.");
  return name;
}

export async function recordCommandBill(name: string, context: CommandContext): Promise<QuickCommandOutcome> {
  const { operationId, fingerprint } = context;
  const payment = await recordMatchedExpenseBillPayment({
    operationId, fingerprint,
    select(schedules, expenses) {
      const bills = schedules.filter(bill => normalizeRemark(bill.name) === name);
      if (bills.length !== 1) throw new ProtocolError(409, bills.length
        ? "Ижил нэртэй хэд хэдэн төлбөр байна. Төлбөрөө жагсаалтаас сонгоно уу."
        : "Ийм нэртэй идэвхтэй төлбөр олдсонгүй. Төлбөрийн нэрийг шалгана уу.");

      const [bill] = bills;
      const amount = billAmount(bill);
      if (!Number.isFinite(amount) || amount <= 0)
        throw new ProtocolError(409, "Төлбөрийн дүнг төгрөгөөр тодорхойлох боломжгүй байна.");

      const expectedAmount = Number(amount.toFixed(2));
      const matches = expenses.filter(expense => expense.amount === expectedAmount
        && expense.date <= context.date && Math.abs(daysUntil(bill.nextDue, expense.date)) <= 3);
      if (matches.length !== 1) {
        const money = formatMoney(amount, "MNT", { precise: true });
        throw new ProtocolError(409, matches.length
          ? `${bill.name} · ${money} дүнтэй хэд хэдэн зарлага байна. Зарлагаа жагсаалтаас сонгоно уу.`
          : `${bill.name} · ${money} дүнтэй тохирох зарлага олдсонгүй.`);
      }
      return { bill, expense: matches[0] };
    },
  });
  const { billName, billId, amount, date, dueDate, executedAt } = payment;
  const money = formatMoney(amount, "MNT", { precise: true });
  return { status: 200, reply: { version: 1, ok: true, code: "08", operationId, executedAt,
    message: `${billName} · ${money} төлөгдсөнөөр бүртгэгдлээ.`,
    data: { billId, amount, currency: "MNT", date, dueDate } } };
}
