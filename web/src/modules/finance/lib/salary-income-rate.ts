import type { ExchangeRate } from "@/lib/fx/types";
import type { SalaryRate } from "./salary";

export function salaryIncomeRate(exchangeRate?: ExchangeRate | null): SalaryRate | null {
  const rate = Number(exchangeRate?.rate);
  return exchangeRate?.rateType === "non_cash_buy" &&
    exchangeRate.baseCurrency === "USD" && exchangeRate.quoteCurrency === "MNT" &&
    Number.isFinite(rate) && rate > 0
    ? { rate, date: exchangeRate.rateDate }
    : null;
}
