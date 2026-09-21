import { and, desc, eq, lte } from "drizzle-orm";
import { ensureSchema, getDb } from "../db/client";
import { exchangeRates } from "../db/schema";
import { ExchangeRateService, type RateRepository } from "./service";
import type { ExchangeRate } from "./types";
export const rateRepository: RateRepository = {
  async latest(date) {
    await ensureSchema();
    const rows = await getDb()
      .selectDistinctOn([exchangeRates.baseCurrency])
      .from(exchangeRates)
      .where(
        and(
          lte(exchangeRates.rateDate, date),
          eq(exchangeRates.quoteCurrency, "MNT"),
          eq(exchangeRates.provider, "golomt"),
          eq(exchangeRates.rateType, "non_cash_sell"),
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
          });
    });
  },
};
export const exchangeRateService = new ExchangeRateService(rateRepository);
