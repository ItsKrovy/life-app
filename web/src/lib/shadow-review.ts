// Runs in the unlocked portal with no database, provider or delivery imports.
import { calculateReport, minor } from "./finance-reports/calculate";
import { reportPeriod, shiftDate } from "./finance-reports/periods";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE, nowInTimeZone } from "./timezone";
import { normalizePlannerSettings } from "../modules/savings/lib/defaults";
import { normalizeAppData } from "../modules/spend/lib/appData";
import { buildLifetimeCache } from "../modules/spend/lib/lifetime-cache";
import { normalizeSubscriptionsData } from "../modules/subscriptions/lib/types";

import { bankBalanceOn, recordDailyBankBalance } from "../modules/spend/lib/bank-ledger";
import { normalizeElectricityData, type ElectricityData } from "../modules/electricity/lib/types";
import { checkShadowNumbers, patchShadowDocument } from "./shadow-write";
import { applySms, parseCredit, parseDebit } from "../modules/spend/lib/sms";
import { previewCommand } from "./quick-command/preview";
import { matchBillCharge } from "../modules/subscriptions/lib/reserve";
import { applyElectricityBalance, electricityReceivedAt, ELECTRICITY_SMS_NUMBER, parseElectricitySms } from "../modules/subscriptions/lib/electricity";
import { recordPayment } from "../modules/subscriptions/lib/calc";

export function reviewPilotWorkspace(rows: [string, string | null][], instant: Date, receipts: unknown[], command = "",
  save?: { inbox: string[] }) {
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
  const originalSpend = spend, originalBills = bills;
  let unlinked = 0;
  for (const rawReceipt of receipts) {
    const r = rawReceipt as Record<string, unknown>;
    if (typeof r?.message !== "string" || r.message.length > 4096 || typeof r.timestamp !== "string" ||
        !Number.isFinite(Date.parse(r.timestamp))) throw new Error("invalid_shadow");
    if (r.kind === "electricity") {
      const received = electricityReceivedAt(r.timestamp, instant);
      const reading = parseElectricitySms(r.message);
      if (r.sender !== ELECTRICITY_SMS_NUMBER || !received || !reading) throw new Error("invalid_shadow");
      const applied = bills && applyElectricityBalance(bills, reading, received, instant);
      // A missing/ambiguous link must not block unrelated bank receipts.
      // Leave the original encrypted receipt available for the next review.
      if (!applied || applied.error) unlinked++;
      else bills = applied.data;
      continue;
    }
    if (r.kind !== undefined || typeof r.credited !== "boolean" ||
        (r.viaBalanceRefresh !== undefined && typeof r.viaBalanceRefresh !== "boolean")) throw new Error("invalid_shadow");
    const parsed = r.credited ? parseCredit(r.message) : parseDebit(r.message);
    if (!parsed || parsed.date !== r.date || minor(parsed.amount) !== r.amountMinor || minor(parsed.balance) !== r.balanceMinor)
      throw new Error("invalid_shadow");
    const bill = bills && !r.credited && parsed.remarks.trim()
      ? matchBillCharge(bills, parsed.remarks, parsed.amount, parsed.date) : null;
    const result = applySms(spend, r.message, nowInTimeZone(DEFAULT_TIME_ZONE, instant), bill, r.timestamp, instant,
      r.viaBalanceRefresh ? "balance-refresh" : "relay");
    spend = result.data;
    const payment = result.billPayment;
    if (bills && payment && !result.duplicate) {
      const paid = recordPayment(bills, payment.billId, payment.amount, payment.paidOn, payment.dueDate);
      if (paid === bills) throw new Error("invalid_shadow");
      bills = paid;
    }
  }
  if (save) {
    const yesterday = shiftDate(calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant), -1);
    // Complete missed days in one ledger pass. Bound the materialized cache
    // even when a device uploads a receipt with a very old date.
    const dates = [yesterday];
    const oldest = spend.bankTransactions?.at(-1)?.date;
    if (oldest) {
      for (let date = shiftDate(yesterday, -1); date >= oldest && dates.length < 366; date = shiftDate(date, -1))
        dates.push(date);
    }
    spend = recordDailyBankBalance(spend, dates, instant);
  }
  let reading: ElectricityData | undefined;
  let help = false;
  let preview = "";
  if (command) {
    const electricity = read("electricity/data.json");
    try {
      const result = previewCommand(command, spend, bills, electricity?.data ?? electricity, instant);
      spend = result.spend;
      bills = result.bills;
      preview = result.message;
      reading = result.reading;
      help = !!result.help;
    } catch { throw new Error("invalid_command"); }
  }
  const warnings = [];
  if (!savings) warnings.push("savings_unavailable");
  if (!bills) warnings.push("bills_unavailable");
  if (bills?.bills.some(b => b.currency && b.currency !== "MNT")) warnings.push("offline_fx_unavailable");
  // Catch up the most recently completed week on explicit unlocked review.
  const period = reportPeriod("scheduled", instant, DEFAULT_TIME_ZONE);
  const sources = { spend, savings, bills, sources: [], warnings };
  const report = calculateReport(sources, period, instant);
  const manual = calculateReport(sources, reportPeriod("manual", instant, DEFAULT_TIME_ZONE), instant);
  const lifetime = buildLifetimeCache(spend, instant, DEFAULT_TIME_ZONE);
  // Locally generated expense IDs may differ across two independent replays.
  // Compare ledger values, dates and totals without depending on those IDs.
  const ledger = (spend.bankTransactions ?? []).map(t =>
    [t.date, t.occurredAt, t.direction, minor(t.amount), minor(t.balance)]);
  const totals = lifetime.summary;
  const evidence = JSON.stringify([ledger, report, totals.spendCount, minor(totals.totalSpend),
    minor(totals.totalSaved), lifetime.categoryBreakdown, preview]);
  const money = new Intl.NumberFormat("mn-MN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const last = spend.expenses[0];
  const balance = bankBalanceOn(spend, calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant));
  const summary = [preview || [
    `${period.start}-өөс эхэлсэн долоо хоногийн зарлага · ${money.format(report.totals.spending / 100)} ${report.currency}`,
    last && `Сүүлд бүртгэсэн зарлага (${last.date}) · ${money.format(last.amount)} ${spend.settings.currency}`,
    balance && `Банкны үлдэгдэл (${balance.observedOn}) · ${money.format(balance.balance)} MNT`,
  ].filter(Boolean).join(". "), unlinked && `Төлбөрт холбоогүй цахилгааны SMS · ${unlinked}`].filter(Boolean).join(". ");
  const reportSummary = [
    `Өмнөх бүтэн долоо хоног · ${period.start} – ${shiftDate(period.endExclusive, -1)}`,
    `Зарлага ${money.format(report.totals.spending / 100)} ${report.currency}`,
    `Банкны SMS-ээр бүртгэсэн орлого ${money.format(report.totals.bankInflows / 100)} MNT, зарлага ${money.format(report.totals.bankOutflows / 100)} MNT`,
    `Явцын тайлан · ${manual.period.start} – ${shiftDate(manual.period.endExclusive, -1)}`,
    `Зарлага ${money.format(manual.totals.spending / 100)} ${manual.currency}`,
    "Зөвхөн бүртгэгдсэн гүйлгээг тооцсон. SMS ирээгүй өдөр гүйлгээ хийгээгүй гэсэн үг биш.",
  ].join("\n");
  const result = { evidence, payload: JSON.stringify({ report, manual, lifetime }), summary, reportSummary };
  if (!save || help) return result;
  const stamp = instant.toISOString();
  const patch = (path: string, before: unknown, after: unknown) => {
    if (before === after) return;
    const text = documents.get(path);
    if (!text) throw new Error("invalid_shadow");
    documents.set(path, patchShadowDocument(text, before, after, stamp));
  };
  patch("spend/data.json", originalSpend, spend);
  patch("subscriptions/data.json", originalBills, bills);
  if (reading) {
    const old = read("electricity/data.json");
    patch("electricity/data.json", normalizeElectricityData(old?.data ?? old), reading);
  }
  const previousSummary = documents.get("spend/summary.json");
  if (previousSummary) checkShadowNumbers(previousSummary);
  const old = read("spend/summary.json");
  if (old != null && (typeof old !== "object" || Array.isArray(old))) throw new Error("invalid_shadow");
  documents.set("spend/summary.json", JSON.stringify({ ...old, updatedAt: stamp, data: lifetime,
    vaultWeekly: report, vaultManual: manual, vaultInbox: save.inbox }));
  return { ...result, rows: [...documents] };
}
