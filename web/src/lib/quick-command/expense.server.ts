import { ProtocolError } from "@/lib/storage-protocol";
import {
  prepareExpenseCreation, unpackSpendWrite,
} from "@/modules/spend/lib/expense-create.server";
import { formatMoney } from "@/modules/spend/lib/format";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { isTrackingEnabled } from "@/modules/spend/types";
import { mutateCommandDocument } from "./mutation.server";
import type { CommandContext } from "./types";

export { parseExpenseArguments, resolveExpenseCategory } from "./expense-input";
import { parseExpenseArguments, resolveExpenseCategory } from "./expense-input";

export function recordCommandExpense({ amount, categoryText }: ReturnType<typeof parseExpenseArguments>, context: CommandContext) {
  return mutateCommandDocument(SPEND_BLOB_PATH, "00", context, (payload, stamp) => {
    const { current } = unpackSpendWrite(payload);
    if (!isTrackingEnabled(current.settings)) throw new ProtocolError(409, "Зарлагын бүртгэл унтраалттай байна.");
    const { category, note } = resolveExpenseCategory(current.settings, categoryText);
    const { currency } = current.settings;
    const next = prepareExpenseCreation(payload, {
      amount, currency, note, category: category.id, date: context.date, operationId: context.operationId,
    }, stamp);
    const money = formatMoney(amount, currency, { precise: true });
    return {
      payload: next.payload,
      message: `${money} · ${category.label} бүртгэгдлээ.`,
      data: { amount, category: category.id, currency, date: context.date },
    };
  });
}
