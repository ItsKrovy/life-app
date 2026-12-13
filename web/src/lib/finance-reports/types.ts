import type { AppData } from "../../modules/spend/types";
import type { PlannerSettings } from "../../modules/savings/lib/defaults";
import type { SubscriptionsData } from "../../modules/subscriptions/lib/types";
import type { DateRange, ReportPeriod } from "./periods";

export type SourceInfo = {
  pathname: string;
  status: "present" | "missing" | "deleted";
  version: string;
  updatedAt: string | null;
};
export type ReportSources = {
  spend: AppData;
  savings: PlannerSettings | null;
  bills: SubscriptionsData | null;
  sources: SourceInfo[];
  warnings: string[];
};
/** Every monetary value in report facts is an integer number of hundredths. */
export type Totals = {
  spending: number; essentialBills: number; discretionary: number;
  savingsTransfers: number; selfTax: number; loanPayments: number;
  refunds: number; recoveryIncome: number; betting: number;
  bankInflows: number; bankOutflows: number; bankOnlyOutflows: number;
  deposits: number | null; creditedInterest: number | null;
  budget: number | null; dailyAverage: number;
  categories: Record<string, number>;
};
export type Comparison = {
  range: DateRange | null;
  totals: Totals | null;
  available: boolean;
  reason: string | null;
  change: number | null;
  percent: number | null;
  baseline: "comparable" | "new_spending" | "no_change" | "unavailable";
};
export type Assessment = "improved" | "mixed" | "worse" | "insufficient_data";
export const assessmentLabels: Record<Assessment, string> = {
  improved: "Сайжирсан",
  mixed: "Холимог үр дүн",
  worse: "Муудсан",
  insufficient_data: "Өгөгдөл хүрэлцэхгүй",
};
export type Evidence = { id: string; label: string; value: string; insertable?: boolean };
export type ReportFacts = {
  version: 1;
  generatedAt: string;
  currency: string;
  period: ReportPeriod;
  sources: SourceInfo[];
  warnings: string[];
  coverageStart: string | null;
  totals: Totals;
  completed: Totals;
  today: Totals | null;
  comparisons: { previous: Comparison; month: Comparison };
  largest: { category: string; amount: number; date: string }[];
  /** Display names captured with the report. Older reports may omit them. */
  categoryLabels?: Record<string, string>;
  balance: {
    opening: { amount: number; observedOn: string } | null;
    closing: { amount: number; observedOn: string } | null;
    change: number | null;
  };
  savings: { opening: number | null; closing: number | null; estimatedGrossInterest: number | null };
  current: {
    asOf: string;
    bankBalance: { amount: number; observedOn: string } | null;
    runwayDays: number | null;
    bills: { due: string; name: string; amount: number | null; original: string; rate: string | null; estimated?: boolean }[] | null;
    loans: { due: string; amount: number }[];
  };
  assessment: Assessment;
  signals: string[];
  evidence: Evidence[];
};

export type OverviewClaim = { text: string; evidenceIds: string[] };
export type AiOverview = {
  assessment: Assessment;
  overview: OverviewClaim[];
  wins: OverviewClaim[];
  concerns: OverviewClaim[];
  actions: OverviewClaim[];
};
export type RenderedReport = { subject: string; html: string; text: string };
export type ReportRun = {
  id: string;
  kind: ReportPeriod["kind"];
  recipient: string;
  sender: string;
  revision: number;
  revisionRequestId?: string;
  contentSourceReportId?: string;
  dedupeKey: string;
  period: ReportPeriod;
  model: string;
  language: string;
  promptVersion: string;
  facts: ReportFacts | null;
  factsHash: string | null;
  overview: AiOverview | null;
  usage: Record<string, number> | null;
  rendered: RenderedReport | null;
  generationStatus: "pending" | "facts" | "ready" | "factual_only";
  deliveryStatus: "pending" | "sending" | "unknown" | "accepted" | "delivered" | "bounced" | "failed";
  attempts: number;
  leaseToken: string | null;
  leaseUntil: string | null;
  nextAttemptAt: string | null;
  providerEmailId: string | null;
  firstSendAttemptAt: string | null;
  acceptedAt: string | null;
  deliveredAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};
