import { ProtocolError } from "@/lib/storage-protocol";
import { normalizeRemark } from "@/modules/spend/lib/categories";
import {
  prepareExpenseCreation, unpackSpendWrite, validExpenseAmount,
} from "@/modules/spend/lib/expense-create.server";
import { formatMoney } from "@/modules/spend/lib/format";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { getSpendCategories, isTrackingEnabled, type AppSettings } from "@/modules/spend/types";
import { mutateCommandDocument } from "./mutation.server";
import type { CommandContext } from "./types";

export function parseExpenseArguments(args: string) {
  const matched = /^(\d+(?:[.,]\d{1,2})?)\s+([\s\S]+)$/.exec(args);
  const amount = matched ? Number(matched[1].replace(",", ".")) : 0;
  if (!matched || !validExpenseAmount(amount)) {
    throw new ProtocolError(400, "Дүн, ангиллаа шалгана уу. Жишээ нь expense 12500 food.");
  }
  return { amount, categoryText: matched[2] };
}

export function resolveExpenseCategory(settings: AppSettings, args: string) {
  const categories = getSpendCategories(settings);
  // Test complete word prefixes so a custom label can contain spaces while
  // the remainder retains the original free-text note.
  const words = [...args.matchAll(/\S+/g)];
  const quoted = /^"([^"\r\n]+)"(?:\s+([\s\S]*))?$/.exec(args);
  const prefixes = quoted
    ? [{ name: quoted[1], note: quoted[2] ?? "" }]
    : words.reverse().map(word => {
      const end = word.index + word[0].length;
      return { name: args.slice(0, end), note: args.slice(end).trimStart() };
    });

  for (const { name, note } of prefixes) {
    const target = normalizeRemark(name);
    const exactId = categories.find(category => category.id === target);
    const matches = exactId ? [exactId] : categories.filter(category => [category.label, ...(category.quickCommandAliases ?? [])]
      .some(alias => normalizeRemark(alias) === target));
    if (matches.length > 1) {
      throw new ProtocolError(409, "Ангиллын нэр давхцаж байна. Ангиллын ID-г оруулна уу.");
    }
    if (matches.length === 1) {
      if (note.length > 1000) throw new ProtocolError(400, "Зарлагын тэмдэглэл хэт урт байна.");
      return { category: matches[0], note };
    }
  }
  throw new ProtocolError(409, "Зарлагын ангилал олдсонгүй. Ангиллын нэр эсвэл ID-г шалгана уу.");
}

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
