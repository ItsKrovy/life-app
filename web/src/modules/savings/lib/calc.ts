import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  differenceInYears,
  endOfMonth,
  format,
  getDaysInMonth,
  isAfter,
  isBefore,
  isSameDay,
  parseISO,
  startOfDay,
  startOfMonth,
} from "date-fns";
import { targetDateAtAge } from "./calendar-countdown";
import type { PlannerSettings } from "./defaults";

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Daily interest on principal (rounded to 2 decimals, matching bank behavior) */
export function dailyInterest(principal: number, annualRatePercent: number): number {
  return round2((principal * (annualRatePercent / 100)) / 365);
}

/**
 * Month interest before tax: principal fixed during the month,
 * daily interest summed for each calendar day.
 */
export function monthlyGrossInterest(
  principal: number,
  annualRatePercent: number,
  daysInMonth: number
): number {
  return round2(dailyInterest(principal, annualRatePercent) * daysInMonth);
}

/** TDBM compound term: published monthly rate applied to current principal. */
export function monthlyCompoundInterest(
  principal: number,
  monthlyRatePercent: number,
): number {
  return round2(principal * (monthlyRatePercent / 100));
}

/** Prorate a monthly compound credit across a partial calendar month. */
export function monthlyCompoundInterestDays(
  principal: number,
  monthlyRatePercent: number,
  days: number,
  daysInMonth: number,
): number {
  if (daysInMonth <= 0 || days <= 0) return 0;
  if (days >= daysInMonth) {
    return monthlyCompoundInterest(principal, monthlyRatePercent);
  }
  return round2(
    monthlyCompoundInterest(principal, monthlyRatePercent) * (days / daysInMonth),
  );
}

export function netAfterTax(gross: number, taxRatePercent: number): number {
  const tax = round2(gross * (taxRatePercent / 100));
  return round2(gross - tax);
}

export function ageFromBirthday(birthday: string | Date, asOf: Date = new Date()): number {
  const bd = typeof birthday === "string" ? parseISO(birthday) : birthday;
  return differenceInYears(asOf, bd);
}

export function retirementDate(birthday: string, retirementAge: number): Date {
  const bd = parseISO(birthday);
  return addDays(bd, Math.round(retirementAge * 365.25));
}

/** More accurate: birthday + N years */
export function dateAtAge(birthday: string, age: number): Date {
  const targetDate = targetDateAtAge(birthday, age);
  return targetDate ? parseISO(targetDate) : new Date(Number.NaN);
}

export type MonthProjection = {
  date: string; // YYYY-MM end of month or snapshot date
  year: number;
  month: number;
  age: number;
  balance: number;
  balanceReal: number; // inflation-adjusted
  grossInterest: number;
  netInterest: number;
  contribution: number;
  totalContributions: number;
  totalInterest: number;
};

export type ProjectionInput = {
  balance: number;
  birthday: string;
  annualRate: number;
  taxRate: number;
  targetRetirementAge: number;
  inflationRate?: number;
  monthlyContribution?: number;
  contributionStartDate?: string | null;
  /** Inclusive last month for the regular monthly contribution. */
  contributionEndDate?: string | null;
  /**
   * When > 0 with `monthlyRate`, this is the TDBM term length (rolled until
   * retirement). When > 0 without `monthlyRate`, interest is simple and
   * credited at each term’s maturity (legacy Golomt national savings).
   * 0 = old demand account (daily accrual).
   */
  termMonths?: number;
  /** TDBM published monthly rate (e.g. 1.06 for 24-month TDB Online). */
  monthlyRate?: number;
  /** Opening date of the current term; defaults to fromDate. */
  termStartDate?: string | null;
  /** Rate used when a term is not completed with bonus (default 2.4). */
  baseRate?: number;
  /** If false, every term uses baseRate. Default true. */
  assumeBonus?: boolean;
  /** Extra one-time deposits: date ISO → amount */
  oneTimeDeposits?: { date: string; amount: number }[];
  /** Extra monthly recurring from date */
  extraMonthly?: { amount: number; startDate?: string }[];
  fromDate?: Date;
  /** Project until this age (defaults to targetRetirementAge) */
  untilAge?: number;
};

export type ProjectionResult = {
  months: MonthProjection[];
  finalBalance: number;
  finalBalanceReal: number;
  totalInterest: number;
  totalContributions: number;
  dailyInterestNow: number;
  thisMonthGross: number;
  thisMonthNet: number;
  thisMonthEndBalance: number;
  daysLeftInMonth: number;
  daysInMonth: number;
  yearsToRetirement: number;
  ageNow: number;
  /** Simple interest paid at term end. Omitted for monthly-credit accounts. */
  termMonths?: number;
  termEndDate?: string | null;
  /** Balance + net interest at the first term’s maturity. */
  termPayout?: number | null;
  termRate?: number;
};

export function retirementProjectionInput(settings: PlannerSettings, asOfDate: string): ProjectionInput {
  return {
    balance: settings.balance,
    birthday: settings.birthday,
    annualRate: settings.annualRate,
    monthlyRate: settings.monthlyRate,
    taxRate: settings.taxRate,
    targetRetirementAge: settings.targetRetirementAge,
    inflationRate: settings.inflationRate,
    monthlyContribution: settings.monthlyContribution,
    contributionStartDate: settings.contributionStartDate,
    contributionEndDate: settings.contributionEndDate,
    termMonths: settings.termMonths,
    termStartDate: settings.termStartDate,
    baseRate: settings.baseRate,
    assumeBonus: settings.assumeBonus,
    fromDate: parseISO(asOfDate),
  };
}

/**
 * Golomt national-savings interest: each monthly deposit earns
 * `annualRate * (monthsRemainingInTerm / 12)` simple interest, paid at maturity.
 * An opening lump (rolled-over previous term) earns `annualRate * (termMonths / 12)`.
 *
 * Matches the published 12-month 18% table: ₮300,000/mo → ₮3,951,000.
 */
export function termSimpleInterest(
  openingBalance: number,
  deposits: number[],
  annualRatePercent: number
): number {
  const rate = annualRatePercent / 100;
  const months = deposits.length;
  if (months <= 0) return 0;
  let interest = openingBalance * rate * (months / 12);
  for (let i = 0; i < months; i++) {
    const monthsHeld = months - i;
    interest += deposits[i]! * rate * (monthsHeld / 12);
  }
  return round2(interest);
}

export function effectiveTermRate(input: Pick<ProjectionInput, "annualRate" | "baseRate" | "assumeBonus">): number {
  if (input.assumeBonus === false) {
    return input.baseRate ?? 2.4;
  }
  return input.annualRate;
}

/**
 * Accurate month-by-month simulation.
 * TDBM compound (`monthlyRate` > 0): published monthly rate credited each month, terms rolled to retirement.
 * Demand account: interest accrues daily on fixed principal; at month-end net interest (after tax) is credited.
 * Legacy term product (`termMonths` > 0, no monthlyRate): simple interest at each term’s maturity, then rolled over.
 * Contributions applied at the start of each month (or on specified dates for one-time).
 */
export function projectSavings(input: ProjectionInput): ProjectionResult {
  if (input.monthlyRate && input.monthlyRate > 0) {
    return projectMonthlyCompound(input);
  }
  if (input.termMonths && input.termMonths > 0) {
    return projectTermSavings(input);
  }
  const from = startOfDay(input.fromDate ?? new Date());
  const endAge = input.untilAge ?? input.targetRetirementAge;
  const endDate = dateAtAge(input.birthday, endAge);
  const inflationAnnual = (input.inflationRate ?? 0) / 100;
  const monthlyInflation = Math.pow(1 + inflationAnnual, 1 / 12) - 1;

  const balance = round2(input.balance);
  let totalInterest = 0;
  let totalContributions = 0;
  const months: MonthProjection[] = [];

  const oneTimeMap = new Map<string, number>();
  for (const d of input.oneTimeDeposits ?? []) {
    const key = d.date.slice(0, 10);
    oneTimeMap.set(key, round2((oneTimeMap.get(key) ?? 0) + d.amount));
  }

  // Current month partial projection
  const daysInMonth = getDaysInMonth(from);
  const monthStart = startOfMonth(from);
  const monthEnd = endOfMonth(from);
  const daysRemaining = differenceInCalendarDays(monthEnd, from) + 1; // include today
  const daysPassed = differenceInCalendarDays(from, monthStart); // full days before today

  const dailyNow = dailyInterest(balance, input.annualRate);
  // Projected remaining days this month use current principal
  const remainingGross = round2(dailyNow * daysRemaining);
  // Already accrued (if we started mid-month): approximate with same daily
  const accruedGross = round2(dailyNow * daysPassed);
  const thisMonthGross = round2(accruedGross + remainingGross);
  const thisMonthNet = netAfterTax(thisMonthGross, input.taxRate);
  const thisMonthEndBalance = round2(balance + thisMonthNet);

  // Starting snapshot
  months.push({
    date: format(from, "yyyy-MM-dd"),
    year: from.getFullYear(),
    month: from.getMonth() + 1,
    age: preciseAge(input.birthday, from),
    balance,
    balanceReal: balance,
    grossInterest: 0,
    netInterest: 0,
    contribution: 0,
    totalContributions: 0,
    totalInterest: 0,
  });

  // Apply remaining of current month, then full months until retirement
  let cursor = from;
  let principal = balance;
  let inflFactor = 1;
  let monthIndex = 0;

  // First partial month: interest for remaining days, credit at month end
  {
    const contrib = getContributionForMonth(cursor, input, oneTimeMap);
    if (contrib > 0) {
      principal = round2(principal + contrib);
      totalContributions = round2(totalContributions + contrib);
    }

    const days = differenceInCalendarDays(endOfMonth(cursor), cursor) + 1;
    const gross = monthlyGrossInterest(principal, input.annualRate, days);
    const net = netAfterTax(gross, input.taxRate);
    principal = round2(principal + net);
    totalInterest = round2(totalInterest + net);
    inflFactor *= 1 + monthlyInflation;
    monthIndex++;

    const end = endOfMonth(cursor);
    if (!isBefore(endDate, end) || isSameDay(endDate, end)) {
      months.push({
        date: format(end, "yyyy-MM-dd"),
        year: end.getFullYear(),
        month: end.getMonth() + 1,
        age: preciseAge(input.birthday, end),
        balance: principal,
        balanceReal: round2(principal / inflFactor),
        grossInterest: gross,
        netInterest: net,
        contribution: contrib,
        totalContributions,
        totalInterest,
      });
    }
    cursor = startOfDay(addDays(endOfMonth(cursor), 1));
  }

  // Full months
  while (isBefore(cursor, endDate) || isSameDay(cursor, endDate)) {
    const monthEndDate = endOfMonth(cursor);
    if (isBefore(endDate, cursor)) break;

    const contrib = getContributionForMonth(cursor, input, oneTimeMap);
    if (contrib > 0) {
      principal = round2(principal + contrib);
      totalContributions = round2(totalContributions + contrib);
    }

    // If retirement falls mid-month, only accrue partial days
    let days: number;
    let snapshotDate: Date;
    if (isBefore(endDate, monthEndDate)) {
      days = Math.max(0, differenceInCalendarDays(endDate, cursor) + 1);
      snapshotDate = endDate;
    } else {
      days = getDaysInMonth(cursor);
      snapshotDate = monthEndDate;
    }

    if (days <= 0) break;

    const gross = monthlyGrossInterest(principal, input.annualRate, days);
    const net = netAfterTax(gross, input.taxRate);
    principal = round2(principal + net);
    totalInterest = round2(totalInterest + net);
    inflFactor *= 1 + monthlyInflation;
    monthIndex++;

    months.push({
      date: format(snapshotDate, "yyyy-MM-dd"),
      year: snapshotDate.getFullYear(),
      month: snapshotDate.getMonth() + 1,
      age: preciseAge(input.birthday, snapshotDate),
      balance: principal,
      balanceReal: round2(principal / inflFactor),
      grossInterest: gross,
      netInterest: net,
      contribution: contrib,
      totalContributions,
      totalInterest,
    });

    if (isBefore(endDate, monthEndDate) || isSameDay(endDate, monthEndDate)) break;
    cursor = startOfDay(addDays(monthEndDate, 1));

    // Safety: max ~50 years
    if (monthIndex > 600) break;
  }

  const ageNow = preciseAge(input.birthday, from);
  const yearsToRetirement = Math.max(0, endAge - ageNow);

  return {
    months,
    finalBalance: principal,
    finalBalanceReal: round2(principal / inflFactor),
    totalInterest,
    totalContributions,
    dailyInterestNow: dailyNow,
    thisMonthGross,
    thisMonthNet,
    thisMonthEndBalance,
    daysLeftInMonth: daysRemaining,
    daysInMonth,
    yearsToRetirement,
    ageNow,
  };
}

/**
 * TDBM compound term deposit: credit published monthly rate each month,
 * then roll the term until retirement. Extra deposits join principal
 * before that month’s interest.
 */
function projectMonthlyCompound(input: ProjectionInput): ProjectionResult {
  const from = startOfDay(input.fromDate ?? new Date());
  const endAge = input.untilAge ?? input.targetRetirementAge;
  const endDate = dateAtAge(input.birthday, endAge);
  const inflationAnnual = (input.inflationRate ?? 0) / 100;
  const monthlyInflation = Math.pow(1 + inflationAnnual, 1 / 12) - 1;
  const monthlyRate = input.monthlyRate ?? 0;
  const termMonths = input.termMonths && input.termMonths > 0 ? input.termMonths : 24;

  const oneTimeMap = new Map<string, number>();
  for (const d of input.oneTimeDeposits ?? []) {
    const key = d.date.slice(0, 10);
    oneTimeMap.set(key, round2((oneTimeMap.get(key) ?? 0) + d.amount));
  }

  const daysInMonth = getDaysInMonth(from);
  const monthStart = startOfMonth(from);
  const monthEndNow = endOfMonth(from);
  const daysRemaining = differenceInCalendarDays(monthEndNow, from) + 1;
  const daysPassed = differenceInCalendarDays(from, monthStart);

  const balance = round2(input.balance);
  // TDBM internet bank shows ACT/365 on the nominal annual rate, not
  // monthlyRate / days-in-this-month (that jumped around 448–463).
  const dailyNow = dailyInterest(balance, input.annualRate);
  const remainingGross = monthlyCompoundInterestDays(
    balance,
    monthlyRate,
    daysRemaining,
    daysInMonth,
  );
  const accruedGross = monthlyCompoundInterestDays(
    balance,
    monthlyRate,
    daysPassed,
    daysInMonth,
  );
  const thisMonthGrossPreview = round2(accruedGross + remainingGross);
  const thisMonthNetPreview = netAfterTax(thisMonthGrossPreview, input.taxRate);
  const thisMonthEndBalancePreview = round2(balance + thisMonthNetPreview);

  let principal = balance;
  let totalInterest = 0;
  let totalContributions = 0;
  let inflFactor = 1;
  const months: MonthProjection[] = [];

  months.push({
    date: format(from, "yyyy-MM-dd"),
    year: from.getFullYear(),
    month: from.getMonth() + 1,
    age: preciseAge(input.birthday, from),
    balance: principal,
    balanceReal: principal,
    grossInterest: 0,
    netInterest: 0,
    contribution: 0,
    totalContributions: 0,
    totalInterest: 0,
  });

  let cursor = from;
  let monthIndex = 0;
  let firstTermPayout: number | null = null;
  let thisMonthGross = thisMonthGrossPreview;
  let thisMonthNet = thisMonthNetPreview;
  let thisMonthEndBalance = thisMonthEndBalancePreview;

  const termAnchor = input.termStartDate
    ? startOfDay(parseISO(input.termStartDate))
    : from;
  const termEnd = addMonths(termAnchor, termMonths);

  while (isBefore(cursor, endDate) || isSameDay(cursor, endDate)) {
    const monthEndDate = endOfMonth(cursor);
    if (isBefore(endDate, cursor)) break;

    const contrib = getContributionForMonth(cursor, input, oneTimeMap);
    if (contrib > 0) {
      principal = round2(principal + contrib);
      totalContributions = round2(totalContributions + contrib);
    }

    const atRetirement =
      isBefore(endDate, monthEndDate) || isSameDay(endDate, monthEndDate);

    let days: number;
    let snapshotDate: Date;
    if (atRetirement && isBefore(endDate, monthEndDate)) {
      days = Math.max(0, differenceInCalendarDays(endDate, cursor) + 1);
      snapshotDate = endDate;
    } else if (monthIndex === 0 && !isSameDay(cursor, startOfMonth(cursor))) {
      days = differenceInCalendarDays(monthEndDate, cursor) + 1;
      snapshotDate = monthEndDate;
    } else {
      days = getDaysInMonth(cursor);
      snapshotDate = monthEndDate;
    }

    if (days <= 0) break;

    const monthDays = getDaysInMonth(cursor);
    const gross = monthlyCompoundInterestDays(
      principal,
      monthlyRate,
      days,
      monthDays,
    );
    const net = netAfterTax(gross, input.taxRate);
    principal = round2(principal + net);
    totalInterest = round2(totalInterest + net);
    inflFactor *= 1 + monthlyInflation;
    monthIndex++;

    if (firstTermPayout == null && monthIndex === termMonths) {
      firstTermPayout = principal;
    }

    months.push({
      date: format(snapshotDate, "yyyy-MM-dd"),
      year: snapshotDate.getFullYear(),
      month: snapshotDate.getMonth() + 1,
      age: preciseAge(input.birthday, snapshotDate),
      balance: principal,
      balanceReal: round2(principal / inflFactor),
      grossInterest: gross,
      netInterest: net,
      contribution: contrib,
      totalContributions,
      totalInterest,
    });

    if (monthIndex === 1) {
      thisMonthGross = gross;
      thisMonthNet = net;
      thisMonthEndBalance = principal;
    }

    if (atRetirement) break;
    cursor = startOfDay(addDays(monthEndDate, 1));
    if (monthIndex > 600) break;
  }

  if (firstTermPayout == null) firstTermPayout = principal;

  const ageNow = preciseAge(input.birthday, from);
  const yearsToRetirement = Math.max(0, endAge - ageNow);

  return {
    months,
    finalBalance: principal,
    finalBalanceReal: round2(principal / inflFactor),
    totalInterest,
    totalContributions,
    dailyInterestNow: dailyNow,
    thisMonthGross,
    thisMonthNet,
    thisMonthEndBalance,
    daysLeftInMonth: daysRemaining,
    daysInMonth,
    yearsToRetirement,
    ageNow,
    termMonths,
    termEndDate: format(termEnd, "yyyy-MM-dd"),
    termPayout: firstTermPayout,
    termRate: input.annualRate,
  };
}

/**
 * Monthly deposits, simple interest paid when the term completes, then
 * the full payout becomes the next term’s opening balance.
 */
function projectTermSavings(input: ProjectionInput): ProjectionResult {
  const from = startOfDay(input.fromDate ?? new Date());
  const endAge = input.untilAge ?? input.targetRetirementAge;
  const endDate = dateAtAge(input.birthday, endAge);
  const inflationAnnual = (input.inflationRate ?? 0) / 100;
  const monthlyInflation = Math.pow(1 + inflationAnnual, 1 / 12) - 1;
  const termMonths = input.termMonths ?? 12;
  const termRate = effectiveTermRate(input);

  const oneTimeMap = new Map<string, number>();
  for (const d of input.oneTimeDeposits ?? []) {
    const key = d.date.slice(0, 10);
    oneTimeMap.set(key, round2((oneTimeMap.get(key) ?? 0) + d.amount));
  }

  const daysInMonth = getDaysInMonth(from);
  const monthEndNow = endOfMonth(from);
  const daysRemaining = differenceInCalendarDays(monthEndNow, from) + 1;

  let principal = round2(input.balance);
  let totalInterest = 0;
  let totalContributions = 0;
  let inflFactor = 1;
  const months: MonthProjection[] = [];

  months.push({
    date: format(from, "yyyy-MM-dd"),
    year: from.getFullYear(),
    month: from.getMonth() + 1,
    age: preciseAge(input.birthday, from),
    balance: principal,
    balanceReal: principal,
    grossInterest: 0,
    netInterest: 0,
    contribution: 0,
    totalContributions: 0,
    totalInterest: 0,
  });

  let termOpening = principal;
  const termDeposits: number[] = [];
  let cursor = from;
  let monthIndex = 0;
  let firstTermPayout: number | null = null;
  let thisMonthGross = 0;
  let thisMonthNet = 0;
  let thisMonthEndBalance = principal;

  while (isBefore(cursor, endDate) || isSameDay(cursor, endDate)) {
    const monthEndDate = endOfMonth(cursor);
    if (isBefore(endDate, cursor)) break;

    const contrib = getContributionForMonth(cursor, input, oneTimeMap);
    if (contrib > 0) {
      principal = round2(principal + contrib);
      totalContributions = round2(totalContributions + contrib);
    }
    termDeposits.push(contrib);

    const atRetirement =
      isBefore(endDate, monthEndDate) || isSameDay(endDate, monthEndDate);
    const termComplete = termDeposits.length >= termMonths;

    let gross = 0;
    let net = 0;
    if (termComplete || atRetirement) {
      gross = termSimpleInterest(termOpening, termDeposits, termRate);
      net = netAfterTax(gross, input.taxRate);
      principal = round2(principal + net);
      totalInterest = round2(totalInterest + net);
      if (firstTermPayout == null) firstTermPayout = principal;
      termOpening = principal;
      termDeposits.length = 0;
    }

    inflFactor *= 1 + monthlyInflation;
    monthIndex++;

    const snapshotDate = atRetirement && isBefore(endDate, monthEndDate)
      ? endDate
      : monthEndDate;

    months.push({
      date: format(snapshotDate, "yyyy-MM-dd"),
      year: snapshotDate.getFullYear(),
      month: snapshotDate.getMonth() + 1,
      age: preciseAge(input.birthday, snapshotDate),
      balance: principal,
      balanceReal: round2(principal / inflFactor),
      grossInterest: gross,
      netInterest: net,
      contribution: contrib,
      totalContributions,
      totalInterest,
    });

    if (monthIndex === 1) {
      thisMonthGross = gross;
      thisMonthNet = net;
      thisMonthEndBalance = principal;
    }

    if (atRetirement) break;
    cursor = startOfDay(addDays(monthEndDate, 1));
    if (monthIndex > 600) break;
  }

  const ageNow = preciseAge(input.birthday, from);
  const yearsToRetirement = Math.max(0, endAge - ageNow);
  const termEnd = endOfMonth(addMonths(startOfMonth(from), termMonths - 1));

  return {
    months,
    finalBalance: principal,
    finalBalanceReal: round2(principal / inflFactor),
    totalInterest,
    totalContributions,
    dailyInterestNow: 0,
    thisMonthGross,
    thisMonthNet,
    thisMonthEndBalance,
    daysLeftInMonth: daysRemaining,
    daysInMonth,
    yearsToRetirement,
    ageNow,
    termMonths,
    termEndDate: format(termEnd, "yyyy-MM-dd"),
    termPayout: firstTermPayout,
    termRate,
  };
}

function preciseAge(birthday: string, asOf: Date): number {
  const bd = parseISO(birthday);
  const days = differenceInCalendarDays(asOf, bd);
  return days / 365.25;
}

function getContributionForMonth(
  monthDate: Date,
  input: ProjectionInput,
  oneTimeMap: Map<string, number>
): number {
  let total = 0;
  const y = monthDate.getFullYear();
  const m = monthDate.getMonth();

  // Regular monthly contribution
  if (input.monthlyContribution && input.monthlyContribution > 0) {
    const start = input.contributionStartDate
      ? startOfDay(parseISO(input.contributionStartDate))
      : startOfDay(new Date(0));
    const monthStart = startOfMonth(monthDate);
    const started = !isBefore(monthStart, startOfMonth(start));
    const ended = input.contributionEndDate
      ? isAfter(
          monthStart,
          startOfMonth(startOfDay(parseISO(input.contributionEndDate))),
        )
      : false;
    if (started && !ended) {
      total = round2(total + input.monthlyContribution);
    }
  }

  // Extra monthly foresee
  for (const em of input.extraMonthly ?? []) {
    if (em.amount <= 0) continue;
    const start = em.startDate ? startOfDay(parseISO(em.startDate)) : startOfDay(new Date());
    if (!isBefore(startOfMonth(monthDate), startOfMonth(start))) {
      total = round2(total + em.amount);
    }
  }

  // One-time deposits in this month
  const days = getDaysInMonth(monthDate);
  for (let d = 1; d <= days; d++) {
    const key = format(new Date(y, m, d), "yyyy-MM-dd");
    if (oneTimeMap.has(key)) {
      total = round2(total + (oneTimeMap.get(key) ?? 0));
      oneTimeMap.delete(key);
    }
  }

  return total;
}

/** Balance at a specific target age */
export function balanceAtAge(input: ProjectionInput, age: number): ProjectionResult {
  return projectSavings({ ...input, untilAge: age });
}

/** Compare base vs foresee scenarios */
export function compareForesee(
  base: ProjectionInput,
  scenarios: {
    id: string;
    name: string;
    type: "one-time" | "monthly";
    amount: number;
    startDate?: string;
  }[]
) {
  const baseProj = projectSavings(base);
  const results = scenarios.map((s) => {
    const input: ProjectionInput = {
      ...base,
      oneTimeDeposits:
        s.type === "one-time"
          ? [...(base.oneTimeDeposits ?? []), { date: s.startDate ?? format(new Date(), "yyyy-MM-dd"), amount: s.amount }]
          : base.oneTimeDeposits,
      extraMonthly:
        s.type === "monthly"
          ? [...(base.extraMonthly ?? []), { amount: s.amount, startDate: s.startDate }]
          : base.extraMonthly,
    };
    const proj = projectSavings(input);
    return {
      scenario: s,
      projection: proj,
      extraAt50: round2(
        projectSavings({ ...input, untilAge: 50 }).finalBalance -
          projectSavings({ ...base, untilAge: 50 }).finalBalance
      ),
      extraAt55: round2(
        projectSavings({ ...input, untilAge: 55 }).finalBalance -
          projectSavings({ ...base, untilAge: 55 }).finalBalance
      ),
      extraAt60: round2(
        projectSavings({ ...input, untilAge: 60 }).finalBalance -
          projectSavings({ ...base, untilAge: 60 }).finalBalance
      ),
      extraInterest: round2(proj.totalInterest - baseProj.totalInterest),
    };
  });
  return { base: baseProj, results };
}

/**
 * Reverse calculator: monthly contribution needed to reach goal at retirement.
 * Binary search on monthly amount.
 */
export function monthlyForGoal(input: Omit<ProjectionInput, "monthlyContribution">, goal: number): number {
  let lo = 0;
  let hi = goal; // upper bound
  // Expand hi if needed
  for (let i = 0; i < 20; i++) {
    const r = projectSavings({ ...input, monthlyContribution: hi });
    if (r.finalBalance >= goal) break;
    hi *= 2;
  }
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const r = projectSavings({ ...input, monthlyContribution: mid });
    if (r.finalBalance < goal) lo = mid;
    else hi = mid;
  }
  return round2(hi);
}

/** Yearly series for charts (sample yearly from monthly) */
export function yearlySeries(months: MonthProjection[]): MonthProjection[] {
  if (months.length === 0) return [];
  const byYear = new Map<number, MonthProjection>();
  for (const m of months) {
    byYear.set(m.year, m);
  }
  // Always include first and last
  const out = [...byYear.values()].sort((a, b) => a.year - b.year);
  if (months[0] && (out[0]?.date !== months[0].date)) {
    out.unshift(months[0]);
  }
  const last = months[months.length - 1];
  if (last && out[out.length - 1]?.date !== last.date) {
    out.push(last);
  }
  return out;
}

/** Effective monthly rate after tax (approx) */
export function effectiveMonthlyRate(annualRate: number, taxRate: number): number {
  // Average month ~30.44 days
  const daily = annualRate / 100 / 365;
  const monthGross = daily * 30.436875;
  return round2(monthGross * (1 - taxRate / 100) * 100 * 100) / 100; // as percent with 2 decimals-ish
}

export function effectiveMonthlyRatePercent(annualRate: number, taxRate: number): number {
  const daily = annualRate / 100 / 365;
  const monthGross = daily * 30.436875;
  return round2(monthGross * (1 - taxRate / 100) * 10000) / 100; // e.g. 0.95%
}

// Re-export date helpers used by UI
export { format, parseISO };
