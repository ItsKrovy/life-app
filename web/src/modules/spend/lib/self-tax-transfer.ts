import type { Expense } from '../types'
import { isSavingsExpense, isSelfTaxExpense } from '../types'

/** Conservatively join the old Sent row to a unique same-day bank savings row. */
export function coalesceSelfTaxTransfers(rows: Expense[]): Expense[] {
  let expenses = rows;
  for (const manual of rows) {
    if (!isSelfTaxExpense(manual) || manual.smsKey) continue;
    const manualMatches = rows.filter((e) => isSelfTaxExpense(e) && !e.smsKey
      && e.date === manual.date && Math.round(e.amount) === Math.round(manual.amount));
    if (manualMatches.length !== 1) continue;
    const matches = expenses.filter((e) => e.id !== manual.id && e.smsKey
      && e.date === manual.date && Math.round(e.amount) === Math.round(manual.amount)
      && (!e.selfTaxReceiptId || !manual.selfTaxReceiptId || e.selfTaxReceiptId === manual.selfTaxReceiptId)
      && (isSavingsExpense(e) || isSelfTaxExpense(e) || /\bsavings?\b/i.test(e.note)));
    if (matches.length !== 1) continue;
    const sms = matches[0]!;
    // Preserve the stable confirmation id and bank evidence in a single row.
    expenses = expenses.filter((e) => e.id !== sms.id).map((e) => e.id === manual.id
      ? { ...e, smsKey: sms.smsKey, note: sms.note, taxedAmount: undefined } : e);
  }
  const receipts = new Set<string>();
  return expenses.filter((e) => {
    if (!e.selfTaxReceiptId) return true;
    if (receipts.has(e.selfTaxReceiptId)) return false;
    receipts.add(e.selfTaxReceiptId);
    return true;
  });
}
