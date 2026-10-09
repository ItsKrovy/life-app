import { addDays, format, parseISO } from "date-fns";
import { dailyInterest, netAfterTax, round2 } from "./calc";
import type { PlannerSettings } from "./defaults";

export type NightlyInterestResult = {
  status: "accrued" | "disabled" | "already-accrued";
  accrualDate: string;
  amountAdded: number;
  daysAccrued?: number;
  accumulatedAmount?: number;
  settings: PlannerSettings;
};

function nextDate(date: string): string {
  return format(addDays(parseISO(date), 1), "yyyy-MM-dd");
}

function rateOn(settings: PlannerSettings, date: string): number {
  return settings.interestRateHistory
    .filter((row) => row.effectiveDate <= date)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
    .at(-1)?.annualRate ?? settings.annualRate;
}

function dailyGross(settings: PlannerSettings, date: string): number {
  const rows = settings.depositHistory.filter((row) => !row.note?.startsWith("Skipped ·"));
  const eligible = (valueDate: string) => settings.interestAccrualRules.transactionEligibleSameDay
    ? valueDate <= date
    : valueDate < date;
  const opening = settings.accrualOpeningBalance;
  // Prefer the confirmed opening balance. Older saves can reconstruct backwards
  // from current principal and the real ledger; planned deposits are excluded.
  const balance = opening && opening.effectiveDate <= date
    ? opening.amount + rows.reduce((sum, row) => {
        const valueDate = (row.valueDate ?? row.date).slice(0, 10);
        return sum + (valueDate >= opening.effectiveDate && eligible(valueDate) ? row.amount : 0);
      }, 0)
    : settings.balance - rows.reduce((sum, row) => {
        const valueDate = (row.valueDate ?? row.date).slice(0, 10);
        return sum + (!eligible(valueDate) ? row.amount : 0);
      }, 0);
  return dailyInterest(round2(balance), rateOn(settings, date));
}

/** The morning job records the previous completed bank day. */
export function completedBankDate(calendarDate: string): string {
  return format(addDays(parseISO(calendarDate), -1), "yyyy-MM-dd");
}

/**
 * Persist all uncovered completed days into the running bank accumulator.
 * accruedThrough is both the covered-through date and the idempotency key.
 */
export function accrueNightlyInterest(
  settings: PlannerSettings,
  accrualDate: string,
  updatedAt: string,
): NightlyInterestResult {
  const latest = [...settings.interestBaselines]
    .sort((a, b) => a.accruedThrough.localeCompare(b.accruedThrough))
    .at(-1);
  if (!latest) {
    return { status: "disabled", accrualDate, amountAdded: 0, settings };
  }
  if (latest.accruedThrough >= accrualDate) {
    return { status: "already-accrued", accrualDate, amountAdded: 0, settings };
  }
  let interestBaselines = [...settings.interestBaselines];
  let amountAdded = 0;
  let accumulatedAmount = 0;
  let daysAccrued = 0;
  for (let date = nextDate(latest.accruedThrough); date <= accrualDate; date = nextDate(date)) {
    const month = date.slice(0, 7);
    const current = interestBaselines
      .filter((row) => row.month === month)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .at(-1);
    const kind = current?.kind ?? latest.kind;
    const gross = dailyGross(settings, date);
    const dailyAmount = kind === "net"
      ? netAfterTax(round2(gross), settings.taxRate)
      : round2(gross);
    accumulatedAmount = round2((current?.amount ?? 0) + dailyAmount);
    amountAdded = round2(amountAdded + dailyAmount);
    daysAccrued++;
    const baseline = {
      month,
      amount: accumulatedAmount,
      kind,
      accruedThrough: date,
      updatedAt,
    };
    interestBaselines = [...interestBaselines.filter((row) => row.month !== month), baseline];
  }

  return {
    status: "accrued",
    accrualDate,
    amountAdded,
    daysAccrued,
    accumulatedAmount,
    settings: {
      ...settings,
      interestBaselines,
    },
  };
}
