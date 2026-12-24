import test from "node:test";
import assert from "node:assert/strict";
import {
  ExchangeRateService,
  parseRates,
  type RateRepository,
} from "./service";
import { convert, fxStatus } from "./calculations";
import { warningText, type ExchangeRate } from "./types";
import { normalizeSubscriptionsData } from "../../modules/subscriptions/lib/types";
import { recordPayment } from "../../modules/subscriptions/lib/calc";
const day = "2026-09-19";
const at = `${day}T16:00:00.000Z`;
function row(currency: string, buy: unknown, sell: unknown) {
  return `<tr><td><img alt=""></td><td>${currency}</td><td>Валют</td><td>3999</td>
    <td>${buy}</td><td>${sell}</td><td>3000</td><td>9999</td></tr>`;
}
function page(date = day, sell: unknown = "3,597", buy: unknown = "") {
  return `<input type="date" id="edit-date" value="${date}">
    <div id="currency-table"><table><tbody>
      <tr><td colspan="3" rowspan="2">Валют</td><td rowspan="2">Монгол банк</td>
        <td colspan="2">Бэлэн бус</td><td colspan="2">Бэлэн</td></tr>
      <tr><td>Авах</td><td>Зарах</td><td>Авах</td><td>Зарах</td></tr>
      ${row("USD", buy, sell)}
      ${row("EUR", "", "4000.1234")}
      ${row("AUG", 7900, 8000)}
    </tbody></table></div>`;
}
function fixture(fetcher: typeof fetch) {
  const saved = new Map<string, ExchangeRate>();
  const repo: RateRepository = {
    latest: async (date) =>
      [...saved.values()]
        .filter((r) => r.rateDate <= date)
        .sort((a, b) => a.rateDate.localeCompare(b.rateDate))
        .reduce<ExchangeRate[]>(
          (all, row) => [
            ...all.filter((r) => r.baseCurrency !== row.baseCurrency),
            row,
          ],
          [],
        ),
    save: async (rates) => {
      for (const r of rates)
        saved.set(
          `${r.baseCurrency}/${r.rateDate}/${r.rateType}/${r.provider}`,
          r,
        );
    },
  };
  return { service: new ExchangeRateService(repo, fetcher), repo, saved };
}
const ok: typeof fetch = async () => new Response(page());
test("parses supported non-cash rates from the TDB table and excludes metals", () => {
  const rates = parseRates(page(), day, at);
  assert.equal(rates.length, 2);
  assert.equal(rates[0].rate, "3597");
  assert.equal(rates[1].rate, "4000.1234");
  assert.equal(rates[0].provider, "tdb");
  assert.equal(convert(7.99, rates[0]).convertedAmount, 28740.03);
  assert.equal(convert(0.29, { ...rates[0], rate: "1" }).convertedAmount, 0.29);
});
test("reads nested text and entities only from the rate table's direct cells", () => {
  const html = `<table>${row("USD", 1, 2)}</table>` + page(day, "3,597", "3,561")
    .replaceAll("<td>Авах</td>", "<th><span>Авах</span></th>")
    .replace(">USD<", "><b>USD</b><")
    .replace("3,597", "3&#44;597")
    .replace("<tbody>", "<tbody><!---->");
  const usd = parseRates(html, day, at).filter(rate => rate.baseCurrency === "USD");
  assert.deepEqual(usd.map(rate => [rate.rateType, rate.rate]), [
    ["non_cash_sell", "3597"],
    ["non_cash_buy", "3561"],
  ]);
});
test("malformed tables, changed columns and missing USD fail safely", () => {
  for (const body of [
    "",
    "<html><h1>Service unavailable</h1></html>",
    page().replace("currency-table", "some-other-table"),
    page().replace("Бэлэн бус", "Бэлэн"),
    page().replace("Авах</td><td>Зарах", "Зарах</td><td>Авах"),
    page().replace(">USD<", ">CAD<"),
  ])
    assert.throws(() => parseRates(body, day, at));
});
test("rejects null, nonnumeric, nonpositive and nonfinite rates", () => {
  for (const value of [null, false, "", "oops", 0, -1, Infinity, NaN])
    assert.throws(() => parseRates(page(day, value), day, at), /TDB USD non_cash_sell/);
});
test("refresh is date-aware and upserts; successful timestamp advances only on success", async () => {
  let url = "";
  const f = fixture(async (input) => {
    url = String(input);
    return new Response(page());
  });
  await f.service.refresh(day, new Date(at));
  await f.service.refresh(day, new Date("2026-09-20T00:00:00Z"));
  assert.equal(f.saved.size, 2);
  assert.equal(url, "https://www.tdbm.mn/mn/exchange-rates");
  assert.equal(
    (await f.repo.latest(day))[0].fetchedAt,
    "2026-09-20T00:00:00.000Z",
  );
});
test("an outdated TDB page cannot be stored as today's rates", async () => {
  const f = fixture(ok);
  await f.service.refresh(day, new Date(at));
  await assert.rejects(f.service.refresh("2026-09-21"), /TDB rate table date 2026-09-19; expected 2026-09-21/);
  assert.equal(f.saved.size, 2);
  assert.equal((await f.repo.latest("2026-09-21"))[0].fetchedAt, at);
});
test("refresh errors identify the failing stage and retain nested network causes", async () => {
  const nested = Object.assign(new Error("socket disconnected"), {
    code: "ECONNRESET",
  });
  const f = fixture(async () => {
    throw new TypeError("fetch failed", { cause: nested });
  });
  await assert.rejects(
    f.service.refresh(day),
    /TDB request failed: TypeError: fetch failed; caused by Error ECONNRESET: socket disconnected/,
  );
  const http = fixture(async () =>
    new Response("", { status: 503, statusText: "Service Unavailable" }),
  );
  await assert.rejects(
    http.service.refresh(day),
    /TDB request returned HTTP 503 Service Unavailable/,
  );
});
for (const [name, fetcher] of Object.entries({
  network: async () => {
    throw new Error("offline");
  },
  http: async () => new Response("", { status: 503 }),
  body: async () => new Response(new ReadableStream({ start: (controller) => controller.error(new Error("stream failed")) })),
  timeout: async () => {
    throw new DOMException("Timed out", "TimeoutError");
  },
  table: async () => new Response("<div>Unexpected HTML</div>"),
}))
  test(`${name} failure preserves last rate and successful timestamp`, async () => {
    const f = fixture(fetcher);
    await f.repo.save(parseRates(page(), day, at));
    await assert.rejects(f.service.refresh("2026-09-21"));
    const rates = await f.service.rates(
      ["USD"],
      new Date("2026-09-21T01:00:00Z"),
    );
    assert.equal(convert(7.99, rates[0]).convertedAmount, 28740.03);
    assert.equal(rates[0].fetchedAt, at);
  });
test("initial use fetches immediately; cached use avoids requests", async () => {
  let calls = 0;
  const f = fixture(async (...args) => {
    calls++;
    return ok(...args);
  });
  const now = new Date(`${day}T00:00:00Z`);
  await f.service.rates(["USD"], now);
  await f.service.rates(["USD"], now);
  await f.service.rates(["AED"], now);
  assert.equal(calls, 1);
});
test("staleness uses rate date and successful refresh; successful refresh clears it", async () => {
  const now = new Date("2026-09-21T00:00:00Z");
  const rates = parseRates(page(), day, "2026-09-18T16:00:00Z");
  assert.equal(
    warningText(fxStatus(rates, ["USD"], now)),
    "Валютын ханш · Хамгийн сүүлд шинэчилсэн: 2 хоногийн өмнө",
  );
  const f = fixture(async () => new Response(page("2026-09-21")));
  await f.repo.save(rates);
  await f.service.refresh("2026-09-21", now);
  assert.equal(
    warningText(
      fxStatus(await f.repo.latest("2026-09-21"), ["USD"], now),
      now,
    ),
    "Валютын ханш · Хамгийн сүүлд шинэчилсэн: минут хүрэхгүй хугацааны өмнө",
  );
  assert.equal(
    fxStatus(rates, ["USD", "JPY"], now).lastSuccessfulRefreshAt,
    null,
  );
});
test("fresh status uses date-fns relative time", () => {
  assert.equal(
    warningText(
      {
        lastSuccessfulRefreshAt: "2026-09-21T00:00:00.000Z",
        isStale: false,
        staleDays: 0,
      },
      new Date("2026-09-21T00:05:00.000Z"),
    ),
    "Валютын ханш · Хамгийн сүүлд шинэчилсэн: 5 минутын өмнө",
  );
});
test("bill originals and payment history remain stable when FX changes", () => {
  const data = normalizeSubscriptionsData({
    bills: [
      {
        id: "netflix",
        name: "Netflix",
        amount: 7.99,
        currency: "USD",
        frequency: "monthly",
        nextDue: day,
      },
    ],
    payments: [],
  });
  const rate = { ...parseRates(page(), day, at)[0], provider: "golomt" as const };
  const conversion = convert(7.99, rate);
  const paid = recordPayment(data, "netflix", 28750, day, day, conversion);
  assert.equal(paid.bills[0].amount, 7.99);
  assert.equal(paid.bills[0].currency, "USD");
  const updated = {
    ...paid,
    bills: paid.bills.map((b) => ({
      ...b,
      conversion: convert(b.amount, { ...rate, provider: "tdb", rate: "4000" }),
    })),
  };
  assert.equal(updated.payments[0].amount, 28750);
  assert.deepEqual(updated.payments[0].conversion, conversion);
});

test("income selects non-cash buy while bills select non-cash sell", () => {
  const body = page(day, "3597", "3587");
  const sell = parseRates(body, day, at);
  const buy = parseRates(body, day, at, "non_cash_buy");
  assert.equal(sell[0].rateType, "non_cash_sell");
  assert.equal(sell[0].rate, "3597");
  assert.equal(buy[0].rateType, "non_cash_buy");
  assert.equal(buy[0].rate, "3587");
  assert.equal(convert(784.75, buy[0]).convertedAmount, 2814898.25);
  assert.throws(() => parseRates(page(), day, at, "non_cash_buy"));
});

test("bill refresh persists both rate types without mixing reads", async () => {
  const saved: ExchangeRate[] = [];
  const repository = (type: ExchangeRate["rateType"]): RateRepository => ({
    latest: async () => saved.filter((rate) => rate.rateType === type),
    save: async (rates) => { saved.push(...rates); },
  });
  const fetcher: typeof fetch = async () => new Response(page(day, "3597", "3587"));
  const bills = new ExchangeRateService(repository("non_cash_sell"), fetcher);
  const income = new ExchangeRateService(repository("non_cash_buy"), fetcher, "non_cash_buy");
  await bills.refresh(day, new Date(at));
  assert.equal((await bills.rates(["USD"], new Date(at)))[0].rate, "3597");
  assert.equal((await income.rates(["USD"], new Date(at)))[0].rate, "3587");
  assert.ok(saved.some((rate) => rate.rateType === "non_cash_buy"));
  assert.ok(saved.some((rate) => rate.rateType === "non_cash_sell"));
});
