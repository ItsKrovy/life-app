// Bundled into the isolated pilot only. No database, provider or delivery imports.
import { calculateReport, minor } from "./finance-reports/calculate";
import { reportPeriod } from "./finance-reports/periods";
import { DEFAULT_TIME_ZONE, nowInTimeZone } from "./timezone";
import { normalizePlannerSettings } from "../modules/savings/lib/defaults";
import { normalizeAppData } from "../modules/spend/lib/appData";
import { buildLifetimeCache } from "../modules/spend/lib/lifetime-cache";
import { normalizeSubscriptionsData } from "../modules/subscriptions/lib/types";

import { applySms, parseCredit, parseDebit } from "../modules/spend/lib/sms";
import { previewCommand } from "./quick-command/preview";
import { matchBillCharge } from "../modules/subscriptions/lib/reserve";
import { recordPayment } from "../modules/subscriptions/lib/calc";

export function reviewPilotWorkspace(rows: [string, string | null][], instant: Date, receipts: unknown[], command = "") {
  const documents = new Map(rows);
  const read = (path: string) => JSON.parse(documents.get(path) ?? "null");
  const raw = read("spend/data.json");
  if (!raw) return null;
  const data = raw.data ?? raw;
  if (!Array.isArray(data.expenses) || !data.budget || !data.settings) throw new Error("invalid_shadow");
  let spend = normalizeAppData(data);
  const planner = read("state/planner.json");
  const subscriptions = read("subscriptions/data.json");
  const savings = planner ? normalizePlannerSettings(planner.settings) : null;
  let bills = subscriptions ? normalizeSubscriptionsData(subscriptions.data ?? subscriptions) : null;
  for (const rawReceipt of receipts) {
    const r = rawReceipt as Record<string, unknown>;
    if (typeof r?.message !== "string" || r.message.length > 4096 || typeof r.timestamp !== "string" ||
        !Number.isFinite(Date.parse(r.timestamp)) || typeof r.credited !== "boolean") throw new Error("invalid_shadow");
    const parsed = r.credited ? parseCredit(r.message) : parseDebit(r.message);
    if (!parsed || parsed.date !== r.date || minor(parsed.amount) !== r.amountMinor || minor(parsed.balance) !== r.balanceMinor)
      throw new Error("invalid_shadow");
    const bill = bills && !r.credited && parsed.remarks.trim()
      ? matchBillCharge(bills, parsed.remarks, parsed.amount, parsed.date) : null;
    const result = applySms(spend, r.message, nowInTimeZone(DEFAULT_TIME_ZONE, instant), bill, r.timestamp, instant);
    spend = result.data;
    const payment = result.billPayment;
    if (bills && payment && !result.duplicate) {
      bills = recordPayment(bills, payment.billId, payment.amount, payment.paidOn, payment.dueDate);
    }
  }
  let preview = "";
  if (command) {
    const electricity = read("electricity/data.json");
    try {
      const result = previewCommand(command, spend, bills, electricity?.data ?? electricity, instant);
      spend = result.spend;
      bills = result.bills;
      preview = result.message;
    } catch { throw new Error("invalid_command"); }
  }
  const warnings = [];
  if (!savings) warnings.push("savings_unavailable");
  if (!bills) warnings.push("bills_unavailable");
  if (bills?.bills.some(b => b.currency && b.currency !== "MNT")) warnings.push("offline_fx_unavailable");
  // Catch up the most recently completed week on explicit unlocked review.
  const period = reportPeriod("scheduled", instant, DEFAULT_TIME_ZONE);
  const report = calculateReport({ spend, savings, bills, sources: [], warnings }, period, instant);
  const lifetime = buildLifetimeCache(spend, instant, DEFAULT_TIME_ZONE);
  // Locally generated expense IDs may differ across two independent replays.
  // Compare ledger values, dates and totals without depending on those IDs.
  const ledger = (spend.bankTransactions ?? []).map(t =>
    [t.date, t.occurredAt, t.direction, minor(t.amount), minor(t.balance)]);
  const totals = lifetime.summary;
  const evidence = JSON.stringify([ledger, report, totals.spendCount, minor(totals.totalSpend),
    minor(totals.totalSaved), lifetime.categoryBreakdown, preview]);
  const money = new Intl.NumberFormat("mn-MN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const summary = preview || `${period.start}-өөс эхэлсэн долоо хоногийн зарлага · ${money.format(report.totals.spending / 100)} ${report.currency}`;
  return { evidence, payload: JSON.stringify({ report, lifetime }), summary };
}
