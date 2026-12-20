// Compute one change for an unlocked preview. Only the vault transport can commit it.
// The preview has no inbox, coordinator, logging, network or persistence code.
import { normalizeElectricityData } from "../../modules/electricity/lib/types";
import { parseRegister, saveReading, seriesForDate } from "../../modules/electricity/lib/readings";
import { addExpense } from "../../modules/spend/lib/apply-expense";
import { lifetimeExpenses } from "../../modules/spend/lib/archive";
import { billExpenseFields } from "../../modules/spend/lib/link-expense-bill";
import { isTrackingEnabled, type AppData } from "../../modules/spend/types";
import { isBillLinkableExpense } from "../../modules/subscriptions/lib/expense-eligibility";
import { recordPayment, unpaidSchedules } from "../../modules/subscriptions/lib/calc";
import type { SubscriptionsData } from "../../modules/subscriptions/lib/types";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "../timezone";
import { parseBillName, selectCommandBill } from "./bill-input";
import { parseExpenseArguments, resolveExpenseCategory } from "./expense-input";
import { commandParser, localCommands } from "./parse";

const parse = commandParser(localCommands);
export function previewCommand(text: string, spend: AppData, bills: SubscriptionsData | null,
  electricity: unknown, instant: Date) {
  const command = text.length <= 1200 && parse(text.trim());
  if (!command) throw new Error("invalid_command");
  const { definition: { code }, args } = command;
  const date = calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant);
  if (code === "00") {
    if (!isTrackingEnabled(spend.settings)) throw new Error("invalid_command");
    const { amount, categoryText } = parseExpenseArguments(args);
    const { category, note } = resolveExpenseCategory(spend.settings, categoryText);
    const added = addExpense(spend, { amount, category: category.id, note, date }, instant);
    return { spend: added.data, bills, message: `Зарлага · ${added.expense.amount} ${spend.settings.currency}` };
  }
  if (code === "01") {
    const data = normalizeElectricityData(electricity);
    const meter = seriesForDate(data.series, date);
    if (!meter) throw new Error("invalid_command");
    const kwh = parseRegister(args);
    const reading = saveReading(data, { date, kwh, seriesId: meter.id }, date);
    return { spend, bills, reading, message: `Заалт · ${kwh} кВт·ц` };
  }
  if (code === "08") {
    if (!bills || spend.settings.currency !== "MNT") throw new Error("invalid_command");
    const incomes = new Set(spend.bankTransactions?.filter(t => t.direction === "income").map(t => t.id));
    const history = lifetimeExpenses(spend);
    const eligible = history.filter(e => isBillLinkableExpense(e) && (!e.smsKey || !incomes.has(e.smsKey)));
    const { bill, expense } = selectCommandBill(parseBillName(args), date, unpaidSchedules(bills), eligible);
    if (bills.bills.filter(b => b.id === bill.id).length !== 1) throw new Error("invalid_command");
    const current = { ...bills, bills: bills.bills.map(b => b.id === bill.id ? bill : b) };
    const paid = recordPayment(current, bill.id, expense.amount, expense.date, bill.nextDue, bill.conversion);
    const fields = billExpenseFields(bill);
    const containers = [spend, ...spend.archives];
    if (paid === current || history.some(row => row.billOccurrenceId === fields.billOccurrenceId) ||
        containers.flatMap(row => row.expenses).filter(row => row.id === expense.id).length !== 1)
      throw new Error("invalid_command");
    const link = <T extends Pick<AppData, "expenses">>(row: T) => row.expenses.includes(expense)
      ? { ...row, expenses: row.expenses.map(item => item === expense ? { ...item, ...fields } : item) } : row;
    return { spend: { ...link(spend), archives: spend.archives.map(link) }, bills: paid, message: `Төлбөр · ${expense.amount} ₮` };
  }
  if (args) throw new Error("invalid_command");
  if (code === "99") return { spend, bills, help: true, message: localCommands.map(c => c.code + " " + c.aliases[0]).join(" · ") };
  if (code !== "11" && code !== "12") throw new Error("invalid_command");
  const trackingEnabled = code === "11";
  return { spend: { ...spend, settings: { ...spend.settings, trackingEnabled } }, bills,
    message: trackingEnabled ? "Зарлагын бүртгэл асаалттай" : "Зарлагын бүртгэл унтраалттай" };
}
