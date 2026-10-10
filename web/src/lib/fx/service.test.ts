import test from "node:test";
import assert from "node:assert/strict";
import {
  ExchangeRateService,
  convert,
  fxStatus,
  parseRates,
  type RateRepository,
} from "./service";
import { warningText, type ExchangeRate } from "./types";
import { normalizeSubscriptionsData } from "../../modules/subscriptions/lib/types";
import { recordPayment } from "../../modules/subscriptions/lib/calc";
const day = "2026-09-19";
const at = `${day}T16:00:00.000Z`;
const payload = (value: unknown = 3597) => ({
  result: {
    USD: {
      fixcurcode: "USD",
      varcurcode: "MNT",
      non_cash_sell: { cvalue: value },
      cash_sell: { cvalue: 9999 },
    },
    EUR: {
      fixcurcode: "EUR",
      varcurcode: "MNT",
      non_cash_sell: { cvalue: 4000.1234 },
    },
    XAU: {
      fixcurcode: "XAU",
      varcurcode: "MNT",
      non_cash_sell: { cvalue: 8000 },
    },
  },
});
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
const ok: typeof fetch = async () => Response.json(payload());
test("parses only non-cash sell, all supported currencies, excluding metals", () => {
  const rates = parseRates(payload(), day, at);
  assert.equal(rates.length, 2);
  assert.equal(rates[0].rate, "3597");
  assert.equal(rates[1].rate, "4000.1234");
  assert.equal(convert(7.99, rates[0]).convertedAmount, 28740.03);
  assert.equal(convert(0.29, { ...rates[0], rate: "1" }).convertedAmount, 0.29);
});
test("malformed, missing USD and missing sell rate fail safely", () => {
  for (const body of [
    null,
    {},
    { result: {} },
    { result: { USD: {} } },
    { result: [] },
  ])
    assert.throws(() => parseRates(body, day, at));
});
test("rejects null, nonnumeric, nonpositive and nonfinite rates", () => {
  for (const value of [null, false, "", "oops", 0, -1, Infinity, NaN])
    assert.throws(() => parseRates(payload(value), day, at));
});
test("refresh is date-aware and upserts; successful timestamp advances only on success", async () => {
  let url = "";
  const f = fixture(async (input) => {
    url = String(input);
    return Response.json(payload());
  });
  await f.service.refresh(day, new Date(at));
  await f.service.refresh(day, new Date("2026-09-20T00:00:00Z"));
  assert.equal(f.saved.size, 2);
  assert.match(url, /date=20260919$/);
  assert.equal(
    (await f.repo.latest(day))[0].fetchedAt,
    "2026-09-20T00:00:00.000Z",
  );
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
    /Golomt request failed: TypeError: fetch failed; caused by Error ECONNRESET: socket disconnected/,
  );
  const http = fixture(async () =>
    new Response("", { status: 503, statusText: "Service Unavailable" }),
  );
  await assert.rejects(
    http.service.refresh(day),
    /Golomt request returned HTTP 503 Service Unavailable/,
  );
});
for (const [name, fetcher] of Object.entries({
  network: async () => {
    throw new Error("offline");
  },
  http: async () => new Response("", { status: 503 }),
  json: async () => new Response("not json"),
  timeout: async () => {
    throw new DOMException("Timed out", "TimeoutError");
  },
  schema: async () => Response.json({ changed: true }),
}))
  test(`${name} failure preserves last rate and successful timestamp`, async () => {
    const f = fixture(fetcher);
    await f.repo.save(parseRates(payload(), day, at));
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
  await f.service.rates(["USD"]);
  await f.service.rates(["USD"]);
  assert.equal(calls, 1);
});
test("staleness uses rate date and successful refresh; successful refresh clears it", async () => {
  const now = new Date("2026-09-21T00:00:00Z");
  const rates = parseRates(payload(), day, "2026-09-18T16:00:00Z");
  assert.equal(
    warningText(fxStatus(rates, ["USD"], now)),
    "Exchange rates · Last Updated: 2 days ago",
  );
  const f = fixture(ok);
  await f.repo.save(rates);
  await f.service.refresh("2026-09-21", now);
  assert.equal(
    warningText(
      fxStatus(await f.repo.latest("2026-09-21"), ["USD"], now),
      now,
    ),
    "Exchange rates · Last Updated: less than a minute ago",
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
    "Exchange rates · Last Updated: 5 minutes ago",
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
  const rate = parseRates(payload(), day, at)[0];
  const conversion = convert(7.99, rate);
  const paid = recordPayment(data, "netflix", 28750, day, day, conversion);
  assert.equal(paid.bills[0].amount, 7.99);
  assert.equal(paid.bills[0].currency, "USD");
  const updated = {
    ...paid,
    bills: paid.bills.map((b) => ({
      ...b,
      conversion: convert(b.amount, { ...rate, rate: "4000" }),
    })),
  };
  assert.equal(updated.payments[0].amount, 28750);
  assert.deepEqual(updated.payments[0].conversion, conversion);
});

test("income selects non-cash buy while bills select non-cash sell", () => {
  const body = payload();
  Object.assign(body.result.USD, {
    non_cash_buy: { cvalue: 3587 },
    cash_buy: { cvalue: 3000 },
  });
  const sell = parseRates(body, day, at);
  const buy = parseRates(body, day, at, "non_cash_buy");
  assert.equal(sell[0].rateType, "non_cash_sell");
  assert.equal(sell[0].rate, "3597");
  assert.equal(buy[0].rateType, "non_cash_buy");
  assert.equal(buy[0].rate, "3587");
  assert.equal(convert(784.75, buy[0]).convertedAmount, 2814898.25);
  assert.throws(() => parseRates(payload(), day, at, "non_cash_buy"));
});

test("bill refresh persists both rate types without mixing reads", async () => {
  const saved: ExchangeRate[] = [];
  const repository = (type: ExchangeRate["rateType"]): RateRepository => ({
    latest: async () => saved.filter((rate) => rate.rateType === type),
    save: async (rates) => { saved.push(...rates); },
  });
  const fetcher: typeof fetch = async () => {
    const body = payload();
    Object.assign(body.result.USD, { non_cash_buy: { cvalue: 3587 } });
    return Response.json(body);
  };
  const bills = new ExchangeRateService(repository("non_cash_sell"), fetcher);
  const income = new ExchangeRateService(repository("non_cash_buy"), fetcher, "non_cash_buy");
  await bills.refresh(day, new Date(at));
  assert.equal((await bills.rates(["USD"], new Date(at)))[0].rate, "3597");
  assert.equal((await income.rates(["USD"], new Date(at)))[0].rate, "3587");
  assert.ok(saved.some((rate) => rate.rateType === "non_cash_buy"));
  assert.ok(saved.some((rate) => rate.rateType === "non_cash_sell"));
});
