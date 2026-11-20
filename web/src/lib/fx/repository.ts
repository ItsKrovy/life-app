import { and, desc, eq, inArray, lt, lte } from "drizzle-orm";
import { ensureSchema, getDb } from "../db/client";
import { exchangeRates } from "../db/schema";
import { ExchangeRateService, type RateRepository } from "./service";
import { FX_PROVIDER, type ExchangeRate, type FxDailyChange } from "./types";
import {
  calculateDailyRateChanges,
  exchangeRateRetentionCutoff,
} from "./maintenance";

export async function deleteExpiredExchangeRates(calendarDate: string): Promise<{
  cutoff: string;
  deletedCount: number;
}> {
  const cutoff = exchangeRateRetentionCutoff(calendarDate);
  await ensureSchema();
  const deleted = await getDb()
    .delete(exchangeRates)
    .where(lt(exchangeRates.rateDate, cutoff))
    .returning({ rateDate: exchangeRates.rateDate });
  return { cutoff, deletedCount: deleted.length };
}

export async function loadDailyExchangeRateChanges(
  calendarDate: string,
  currencies: string[],
): Promise<FxDailyChange[]> {
  if (!currencies.length) return [];
  const previousDate = exchangeRateRetentionCutoff(calendarDate, 1);
  await ensureSchema();
  const rows = await getDb()
    .select()
    .from(exchangeRates)
    .where(
      and(
        inArray(exchangeRates.baseCurrency, currencies),
        inArray(exchangeRates.rateDate, [previousDate, calendarDate]),
        eq(exchangeRates.quoteCurrency, "MNT"),
        eq(exchangeRates.provider, FX_PROVIDER),
        eq(exchangeRates.rateType, "non_cash_sell"),
      ),
    );
  return calculateDailyRateChanges(
    rows as ExchangeRate[],
    calendarDate,
    currencies,
  );
}

function repositoryFor(rateType: ExchangeRate["rateType"]): RateRepository { return {
  async latest(date) {
    await ensureSchema();
    const rows = await getDb()
      .selectDistinctOn([exchangeRates.baseCurrency])
      .from(exchangeRates)
      .where(
        and(
          lte(exchangeRates.rateDate, date),
          eq(exchangeRates.quoteCurrency, "MNT"),
          eq(exchangeRates.provider, FX_PROVIDER),
          eq(exchangeRates.rateType, rateType),
        ),
      )
      .orderBy(exchangeRates.baseCurrency, desc(exchangeRates.rateDate));
    return rows as ExchangeRate[];
  },
  async save(rates) {
    await ensureSchema();
    await getDb().transaction(async (tx) => {
      for (const rate of rates)
        await tx
          .insert(exchangeRates)
          .values(rate)
          .onConflictDoUpdate({
            target: [
              exchangeRates.baseCurrency,
              exchangeRates.quoteCurrency,
              exchangeRates.rateType,
              exchangeRates.provider,
              exchangeRates.rateDate,
            ],
            set: { rate: rate.rate, fetchedAt: rate.fetchedAt },
            setWhere: lte(exchangeRates.fetchedAt, rate.fetchedAt),
          });
    });
  },
}; }
export const rateRepository = repositoryFor("non_cash_sell");
export const incomeExchangeRateService = new ExchangeRateService(repositoryFor("non_cash_buy"), fetch, "non_cash_buy");
export const exchangeRateService = new ExchangeRateService(rateRepository);
