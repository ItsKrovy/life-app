import { APP_AI_SETTINGS, generateJsonResponse } from "@/lib/ai-response";
import { ProtocolError } from "@/lib/storage-protocol";
import { readSubscriptionsData } from "@/modules/subscriptions/lib/blob";
import { survivalWithBillHold } from "./bill-hold";
import { activeLoans, daysUntilDue, loanCycle, loanRemaining, sortByDueDate, summarizeLoans } from "./loans";
import { pendingPauseSavings } from "./pause-savings";
import { loadSpendData } from "./spend-blob";

export async function recommendLoanPlan(now: Date) {
  const [data, bills] = await Promise.all([loadSpendData(), readSubscriptionsData()]);
  const open = sortByDueDate(activeLoans(data.loans));
  if (open.length === 0) throw new ProtocolError(400, "Төлөх үлдэгдэлтэй зээл алга.");
  const cycle = loanCycle(survivalWithBillHold(data, now, bills), pendingPauseSavings(data)?.amount ?? 0);
  const totals = summarizeLoans(open, now, cycle);
  try {
    const { value } = await generateJsonResponse({
      ...APP_AI_SETTINGS,
      input: [
        { role: "developer", content: "Write a brief Mongolian loan repayment recommendation from the supplied figures. Refer to debts by their given numbers. Prioritize overdue and near-term deadlines. Treat cash for the cycle as a ceiling before ordinary living costs. Flag any shortfall. If cash is unknown or unsupported, explain the uncertainty. Do not invent interest rates, income, fees or cash, double-count commitments, suggest borrowing, or assume savings can be spent. Include no account instructions. Return the recommendation in at most 1000 characters." },
        { role: "user", content: JSON.stringify({ currency: data.settings.currency, cycle, totals, loans: open.slice(0, 25).map((loan, index) => ({
          number: index + 1, balance: loanRemaining(loan), daysUntil: daysUntilDue(loan.dueDate, now),
        })), otherLoans: Math.max(0, open.length - 25) }) },
      ],
      text: { format: { type: "json_schema", name: "loan_plan", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["recommendation"],
        properties: { recommendation: { type: "string" } },
      } } },
    });
    const text = (value as { recommendation?: unknown } | null)?.recommendation;
    if (typeof text !== "string" || !text.trim() || text.length > 1600) throw new Error("invalid_ai_output");
    return text.trim();
  } catch {
    throw new ProtocolError(502, "AI зөвлөмж авах боломжгүй байна. Дахин оролдоно уу.");
  }
}
