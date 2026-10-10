import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "../timezone";
import {
  currencies,
  type ExchangeRate,
  type Conversion,
  type FxStatus,
} from "./types";
export const FX_CONFIG = {
  endpoint: "https://www.golomtbank.com/api/exchange",
  timeout: 10000,
  provider: "golomt",
} as const;

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [`${error.name}: ${error.message}`];
  let cause = error.cause;
  const seen = new Set<unknown>([error]);
  while (cause && !seen.has(cause)) {
    seen.add(cause);
    if (cause instanceof Error) {
      const code = (cause as Error & { code?: unknown }).code;
      parts.push(
        `${cause.name}${typeof code === "string" ? ` ${code}` : ""}: ${cause.message}`,
      );
      cause = cause.cause;
    } else {
      parts.push(String(cause));
      break;
    }
  }
  return parts.join("; caused by ");
}
export interface RateRepository {
  latest(date: string): Promise<ExchangeRate[]>;
  save(rates: ExchangeRate[]): Promise<void>;
}
export function parseRates(
  payload: unknown,
  rateDate: string,
  fetchedAt: string,
  rateType: ExchangeRate["rateType"] = "non_cash_sell",
): ExchangeRate[] {
  const result = (payload as { result?: Record<string, unknown> } | null)
    ?.result;
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid Golomt result");
  const rates: ExchangeRate[] = [];
  for (const currency of currencies.filter((c) => c !== "MNT")) {
    const entry = result[currency] as
      | {
          fixcurcode?: string;
          varcurcode?: string;
          non_cash_sell?: { cvalue?: unknown };
          non_cash_buy?: { cvalue?: unknown };
        }
      | undefined;
    const value = entry?.[rateType]?.cvalue;
    if (
      entry?.fixcurcode !== currency ||
      entry?.varcurcode !== "MNT" ||
      !(typeof value === "number" || typeof value === "string") ||
      !/^\d+(\.\d+)?$/.test(String(value)) ||
      !Number.isFinite(Number(value)) ||
      Number(value) <= 0
    )
      continue;
    rates.push({
      baseCurrency: currency,
      quoteCurrency: "MNT",
      rate: String(value),
      rateType,
      provider: "golomt",
      rateDate,
      fetchedAt,
    });
  }
  if (!rates.some((r) => r.baseCurrency === "USD"))
    throw new Error(`Golomt USD ${rateType} rate unavailable`);
  return rates;
}
// Decimal multiplication in integer space; round half up to two monetary decimals.
export function convert(amount: number, rate: ExchangeRate): Conversion {
  const input = String(amount);
  if (!/^\d+(\.\d+)?$/.test(input) || !/^\d+(\.\d+)?$/.test(rate.rate))
    throw new Error("Invalid money value");
  const [a, af = ""] = input.split(".");
  const [r, rf = ""] = rate.rate.split(".");
  const divisor = 10n ** BigInt(af.length + rf.length);
  const cents =
    (BigInt(a + af) * BigInt(r + rf) * 100n + divisor / 2n) / divisor;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Amount too large");
  return {
    originalAmount: amount,
    originalCurrency: rate.baseCurrency,
    convertedAmount: Number(cents) / 100,
    convertedCurrency: "MNT",
    exchangeRate: rate.rate,
    exchangeRateDate: rate.rateDate,
    exchangeRateProvider: rate.provider,
    exchangeRateType: rate.rateType,
  };
}
export function fxStatus(
  rates: ExchangeRate[],
  requested: string[],
  now = new Date(),
): FxStatus {
  const used = requested.map((c) => rates.find((r) => r.baseCurrency === c));
  const last =
    used.length && used.every(Boolean)
      ? used.map((r) => r!.fetchedAt).sort()[0]
      : null;
  const today = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  const oldestDate = used
    .filter(Boolean)
    .map((r) => r!.rateDate)
    .sort()[0];
  const staleDays = last
    ? Math.max(
        0,
        Math.round(
          (Date.parse(today) -
            Date.parse(
              calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(last)),
            )) /
            86400000,
        ),
        Math.round((Date.parse(today) - Date.parse(oldestDate)) / 86400000),
      )
    : 0;
  return {
    lastSuccessfulRefreshAt: last,
    staleDays,
    isStale: !last || staleDays > 0,
  };
}
export class ExchangeRateService {
  constructor(
    private repository: RateRepository,
    private fetcher: typeof fetch = fetch,
    private rateType: ExchangeRate["rateType"] = "non_cash_sell",
  ) {}
  async refresh(date = calendarDateInTimeZone(), now = new Date()) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw new Error("Invalid rate date");
    let response: Response;
    try {
      response = await this.fetcher(
        `${FX_CONFIG.endpoint}?date=${date.replaceAll("-", "")}`,
        { signal: AbortSignal.timeout(FX_CONFIG.timeout) },
      );
    } catch (error) {
      throw new Error(`Golomt request failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new Error(
        `Golomt request returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error(`Golomt response was not valid JSON: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    let rates: ExchangeRate[];
    try {
      rates = parseRates(payload, date, now.toISOString(), this.rateType);
      if (this.rateType === "non_cash_sell") {
        try {
          rates.push(...parseRates(payload, date, now.toISOString(), "non_cash_buy"));
        } catch { /* Missing buy rates must not prevent bill rate updates. */ }
      }
    } catch (error) {
      throw new Error(`Golomt response validation failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    try {
      await this.repository.save(rates);
    } catch (error) {
      throw new Error(`Saving exchange rates failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    return rates;
  }
  async rates(requested: string[], now = new Date()) {
    const date = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
    let rates = await this.repository.latest(date);
    if (
      requested.some(
        (c) => c !== "MNT" && !rates.some((r) => r.baseCurrency === c),
      )
    ) {
      try {
        await this.refresh(date, now);
        rates = await this.repository.latest(date);
      } catch (error) {
        console.error("Golomt refresh failed; retaining saved rates", error);
      }
    }
    return rates;
  }
  async getRate(from: string, to = "MNT", date?: string) {
    if (to !== "MNT")
      throw new Error("Only foreign currency to MNT is supported");
    const rates = date
      ? await this.repository.latest(date)
      : await this.rates([from]);
    return rates.find((r) => r.baseCurrency === from) ?? null;
  }
}
