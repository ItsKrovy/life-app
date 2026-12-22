import type { ExchangeRate } from "@/lib/fx/types";

export function salaryIncomeRate(exchangeRate?: ExchangeRate | null): SalaryRate | null {
  const rate = Number(exchangeRate?.rate);
  return exchangeRate?.rateType === "non_cash_buy" &&
    exchangeRate.baseCurrency === "USD" && exchangeRate.quoteCurrency === "MNT" &&
    Number.isFinite(rate) && rate > 0
    ? { rate, date: exchangeRate.rateDate }
    : null;
}

export type SalaryRate = { rate: number; date: string };

export function estimateSalary(grossUsd: number, incomeRate: SalaryRate | null) {
  const taxUsd = grossUsd * 0.15;
  const transferUsd = 10;
  const netUsd = Math.max(0, Math.round((grossUsd * 0.85 - transferUsd) * 100) / 100);
  return {
    taxUsd,
    transferUsd,
    netUsd,
    netMnt: incomeRate ? Math.round(netUsd * incomeRate.rate) : null,
  };
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const mnt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export const formatSalaryUsd = (amount: number) => usd.format(amount);
export const formatSalaryMnt = (amount: number) => `₮${mnt.format(amount)}`;
