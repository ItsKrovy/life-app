/**
 * Run: npx tsx src/lib/cron.test.ts
 */
import {
  cronAuthorized,
  cronSecretFromRequest,
  isCronWindow,
} from "./cron";
import {
  calculateDailyRateChanges,
  exchangeRateRetentionCutoff,
} from "./fx/maintenance";
import type { ExchangeRate } from "./fx/types";

const secret = "cron-test-secret";

function req(headers: Record<string, string>): Request {
  return new Request("https://example.com/api/cj", { headers });
}

const checks: Array<[string, boolean]> = [
  [
    "x-cron-secret header is read",
    cronSecretFromRequest(req({ "x-cron-secret": secret })) === secret,
  ],
  [
    "X_CRON_SECRET header is read",
    cronSecretFromRequest(req({ X_CRON_SECRET: secret })) === secret,
  ],
  [
    "Authorization Bearer is read",
    cronSecretFromRequest(req({ authorization: `Bearer ${secret}` })) ===
      secret,
  ],
  [
    "missing header is null",
    cronSecretFromRequest(req({})) === null,
  ],
  [
    "matching x-cron-secret authorizes",
    cronAuthorized(req({ "x-cron-secret": secret }), secret),
  ],
  [
    "wrong secret is rejected",
    !cronAuthorized(req({ "x-cron-secret": "nope" }), secret),
  ],
  [
    "missing header is rejected",
    !cronAuthorized(req({}), secret),
  ],
  [
    "Bearer matching secret authorizes",
    cronAuthorized(req({ authorization: `Bearer ${secret}` }), secret),
  ],
  [
    "empty expected secret never authorizes",
    !cronAuthorized(req({ "x-cron-secret": secret }), ""),
  ],
];

// 00:02 / 00:00 / 00:10 Ulaanbaatar = 16:02 / 16:00 / 16:10 UTC the previous day.
const inside = new Date("2026-09-06T16:02:00.000Z");
const start = new Date("2026-09-06T16:00:00.000Z");
const end = new Date("2026-09-06T16:10:00.000Z");
const after = new Date("2026-09-06T16:11:00.000Z");
const before = new Date("2026-09-06T15:59:00.000Z");
const utcMidnight = new Date("2026-09-07T00:02:00.000Z");

checks.push(
  ["00:02 Mongolia is inside the window", isCronWindow(inside)],
  ["00:00 Mongolia is inside the window", isCronWindow(start)],
  ["00:10 Mongolia is inside the window", isCronWindow(end)],
  ["00:11 Mongolia is outside the window", !isCronWindow(after)],
  ["23:59 Mongolia is outside the window", !isCronWindow(before)],
  ["00:02 UTC is outside the Mongolia window", !isCronWindow(utcMidnight)],
  [
    "FX retention keeps exactly seven days and deletes older dates",
    exchangeRateRetentionCutoff("2026-09-22") === "2026-09-15",
  ],
);

const rate = (rateDate: string, value: string): ExchangeRate => ({
  baseCurrency: "USD",
  quoteCurrency: "MNT",
  rate: value,
  rateType: "non_cash_sell",
  provider: "golomt",
  rateDate,
  fetchedAt: `${rateDate}T00:00:00.000Z`,
});
const dailyChanges = calculateDailyRateChanges(
  [rate("2026-09-21", "3580.1"), rate("2026-09-22", "3595.8")],
  "2026-09-22",
  ["USD"],
);
checks.push(
  [
    "FX banner reports today's change from exactly one day earlier",
    dailyChanges[0]?.direction === "up" && dailyChanges[0]?.amount === 15.7,
  ],
  [
    "FX banner change disappears the next day without a new rate",
    calculateDailyRateChanges(
      [rate("2026-09-21", "3580.1"), rate("2026-09-22", "3595.8")],
      "2026-09-23",
      ["USD"],
    ).length === 0,
  ],
);

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label);
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ cron checks passed");
