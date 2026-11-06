import { createDefaultAppData, type Expense } from "../../modules/spend/types";
import { createDefaultSettings } from "../../modules/savings/lib/defaults";
import { createDefaultSubscriptionsData } from "../../modules/subscriptions/lib/types";
import type { AiOverview, ReportFacts, ReportSources } from "./types";

export function fixtureSources(): ReportSources {
  const spend = createDefaultAppData();
  spend.revenue.spendFrom = "2026-09-01";
  spend.budget = { dailyLimit: 100, updatedAt: "2026-08-31T00:00:00Z" };
  const savings = createDefaultSettings();
  savings.depositHistory = [];
  savings.accrualOpeningBalance = { amount: 1000, effectiveDate: "2026-09-01" };
  return { spend, savings, bills: createDefaultSubscriptionsData(), sources: ["spend/data.json", "state/planner.json", "subscriptions/data.json"].map(pathname => ({ pathname, status: "present", updatedAt: "2026-11-07T00:00:00Z", version: "test-v1" })), warnings: [] };
}
export function expense(id: string, date: string, amount = 10.25, extra: Partial<Expense> = {}): Expense {
  return { id, date, amount, createdAt: `${date}T01:00:00Z`, category: "food", note: "private merchant note", ...extra };
}
export function fixtureOverview(facts: ReportFacts): AiOverview {
  const claim = { text: "Review recorded purchase activity and verify history coverage.", evidenceIds: ["quality"] };
  return { assessment: facts.assessment, overview: [claim], wins: [], concerns: [claim], actions: [claim, claim, claim] };
}
