import { DomUtils, parseDocument } from "htmlparser2";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "../timezone";
import { currencies, FX_PROVIDER, type ExchangeRate } from "./types";

const FX_CONFIG = {
  endpoint: "https://www.tdbm.mn/mn/exchange-rates",
  timeout: 10000,
} as const;
const foreignCurrencies = new Set<string>(currencies.filter((code) => code !== "MNT"));
const nonCashColumns = { non_cash_buy: 4, non_cash_sell: 5 } as const;
const rateTypes = ["non_cash_buy", "non_cash_sell"] as const;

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
  html: string,
  rateDate: string,
  fetchedAt: string,
  rateType: ExchangeRate["rateType"] = "non_cash_sell",
): ExchangeRate[] {
  const document = parseDocument(html);
  const table = DomUtils.getElementById("currency-table", document);
  const [groups, headings, ...dataRows] = table
    ? DomUtils.getElementsByTagName("tr", table.children)
    : [];
  if (!groups || !headings) throw new Error("Unrecognized TDB currency table");
  const isHeaderCell = (name: string) => name === "th" || name === "td";
  const groupCells = DomUtils.getElementsByTagName(isHeaderCell, groups.children, false);
  const headingCells = DomUtils.getElementsByTagName(isHeaderCell, headings.children, false);
  if (
    groupCells.length !== 4 ||
    DomUtils.textContent(groupCells[2]).trim() !== "Бэлэн бус" ||
    headingCells.length !== 4 ||
    DomUtils.textContent(headingCells[0]).trim() !== "Авах" ||
    DomUtils.textContent(headingCells[1]).trim() !== "Зарах"
  ) {
    throw new Error("Unrecognized TDB currency table");
  }
  const pageDate = DomUtils.getElementById("edit-date", document)?.attribs.value;
  if (pageDate !== rateDate) {
    throw new Error(`TDB rate table date ${pageDate ?? "unavailable"}; expected ${rateDate}`);
  }

  const rates: Record<ExchangeRate["rateType"], ExchangeRate[]> = {
    non_cash_buy: [],
    non_cash_sell: [],
  };
  for (const row of dataRows) {
    const cells = DomUtils.getElementsByTagName("td", row.children, false);
    if (cells.length !== 8) continue;
    const currency = DomUtils.textContent(cells[1]).trim();
    if (!foreignCurrencies.has(currency)) continue;

    for (const type of rateTypes) {
      const value = DomUtils.textContent(cells[nonCashColumns[type]]).trim();
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) continue;
      const rate = value.replaceAll(",", "");
      if (!Number.isFinite(Number(rate)) || Number(rate) <= 0) continue;
      rates[type].push({
        baseCurrency: currency,
        quoteCurrency: "MNT",
        rate,
        rateType: type,
        provider: FX_PROVIDER,
        rateDate,
        fetchedAt,
      });
    }
  }
  if (!rates[rateType].some((r) => r.baseCurrency === "USD"))
    throw new Error(`TDB USD ${rateType} rate unavailable`);
  if (rateType === "non_cash_sell" && rates.non_cash_buy.some((r) => r.baseCurrency === "USD"))
    return [...rates.non_cash_sell, ...rates.non_cash_buy];
  return rates[rateType];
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
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw new Error("Invalid rate date");
    let response: Response;
    try {
      response = await this.fetcher(FX_CONFIG.endpoint, {
        signal: AbortSignal.timeout(FX_CONFIG.timeout),
      });
    } catch (error) {
      throw new Error(`TDB request failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new Error(
        `TDB request returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
      );
    }
    let html: string;
    try {
      html = await response.text();
    } catch (error) {
      throw new Error(`Reading TDB response failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    let rates: ExchangeRate[];
    try {
      rates = parseRates(html, date, now.toISOString(), this.rateType);
    } catch (error) {
      throw new Error(`TDB response validation failed: ${errorMessage(error)}`, {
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
        (c) => foreignCurrencies.has(c) && !rates.some((r) => r.baseCurrency === c),
      )
    ) {
      try {
        await this.refresh(date, now);
        rates = await this.repository.latest(date);
      } catch (error) {
        console.error("TDB refresh failed; retaining saved rates", error);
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
