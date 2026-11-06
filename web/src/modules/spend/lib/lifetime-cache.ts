import { parseISO } from "date-fns";
import { newerSide, type MergeArgs } from "@/lib/merge";
import {
  calendarDateInTimeZone,
  DEFAULT_TIME_ZONE,
  nowInTimeZone,
} from "@/lib/timezone";
import {
  createDefaultAppData,
  isSavingsExpense,
  isSelfTaxExpense,
  isLoanPaymentExpense,
  isRefundedExpense,
  isRecoveryIncome,
  type AppData,
  type CategoryId,
  type Expense,
} from "../types";
import { RETIRED_ACHIEVEMENT_IDS } from "./achievements";
import { lifetimeExpenses } from "./archive";
import { lifetimeSummary, type LifetimeSummary } from "./lifetime";
import { categoryBreakdown } from "./stats";

export type LifetimeCache = {
  generatedAt: string;
  calendarDate: string;
  timeZone: string;
  summary: LifetimeSummary;
  categoryBreakdown: { category: CategoryId; total: number }[];
};

function consumeExpenses(rows: Expense[]): Expense[] {
  return rows.filter((row) => (!row.bet || row.bet.status === 'lost') && !isRecoveryIncome(row) && !isRefundedExpense(row) && !isSavingsExpense(row) && !isSelfTaxExpense(row) && !isLoanPaymentExpense(row));
}

export function buildLifetimeCache(
  data: AppData,
  instant = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
): LifetimeCache {
  const now = nowInTimeZone(timeZone, instant);
  const summary = lifetimeSummary(data, now);
  const breakdown = summary.firstDate
    ? categoryBreakdown(
        consumeExpenses(lifetimeExpenses(data)),
        parseISO(`${summary.firstDate}T12:00:00`),
        now,
      )
    : [];
  return {
    generatedAt: instant.toISOString(),
    calendarDate: calendarDateInTimeZone(timeZone, instant),
    timeZone,
    summary,
    categoryBreakdown: breakdown,
  };
}

export function parseLifetimeCache(raw: unknown): LifetimeCache | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<LifetimeCache>;
  if (!row.summary || typeof row.summary !== "object") return null;
  if (!Array.isArray(row.summary.achievements)) return null;
  if (!Array.isArray(row.categoryBreakdown)) return null;
  return {
    generatedAt:
      typeof row.generatedAt === "string"
        ? row.generatedAt
        : new Date().toISOString(),
    calendarDate:
      typeof row.calendarDate === "string" ? row.calendarDate : "",
    timeZone:
      typeof row.timeZone === "string" ? row.timeZone : DEFAULT_TIME_ZONE,
    summary: {
      ...row.summary,
      achievements: row.summary.achievements.filter((item) => !RETIRED_ACHIEVEMENT_IDS.has(item.id)),
    },
    categoryBreakdown: row.categoryBreakdown,
  };
}

const EMPTY_CACHE: LifetimeCache = {
  generatedAt: "",
  calendarDate: "",
  timeZone: DEFAULT_TIME_ZONE,
  summary: lifetimeSummary(createDefaultAppData()),
  categoryBreakdown: [],
};

export function emptyLifetimeCache(): LifetimeCache {
  return EMPTY_CACHE;
}

export function isLifetimeCachePopulated(cache: LifetimeCache): boolean {
  return Boolean(cache.generatedAt);
}

export function normalizeLifetimeCache(raw: unknown): LifetimeCache {
  return parseLifetimeCache(raw) ?? emptyLifetimeCache();
}

/** Last write wins by `generatedAt` (cron snapshot). Ties keep local. */
export function mergeLifetimeCache(
  args: MergeArgs<LifetimeCache>,
): LifetimeCache {
  const localTs = args.local.generatedAt || args.localUpdatedAt;
  const remoteTs = args.remote.generatedAt || args.remoteUpdatedAt;
  return newerSide(localTs, remoteTs) === "local" ? args.local : args.remote;
}
