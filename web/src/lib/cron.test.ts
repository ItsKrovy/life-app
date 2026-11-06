/**
 * Run: npx tsx src/lib/cron.test.ts
 */
import {
  cronAuthorized,
  cronSecretFromRequest,
  isCronWindow,
} from "./cron";
import { readFileSync } from "node:fs";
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

// Mongolia is UTC+8; the closing minute remains inclusive through :59.999.
for (const [local, utc, expected] of [
  ["2026-09-07T07:59:59.999+08:00", "2026-09-06T23:59:59.999Z", false],
  ["2026-09-07T08:00:00.000+08:00", "2026-09-07T00:00:00.000Z", true],
  ["2026-09-07T08:02:00.000+08:00", "2026-09-07T00:02:00.000Z", true],
  ["2026-09-07T08:10:00.000+08:00", "2026-09-07T00:10:00.000Z", true],
  ["2026-09-07T08:10:59.999+08:00", "2026-09-07T00:10:59.999Z", true],
  ["2026-09-07T08:11:00.000+08:00", "2026-09-07T00:11:00.000Z", true],
  ["2026-09-07T08:30:00.000+08:00", "2026-09-07T00:30:00.000Z", true],
  ["2026-09-07T08:59:59.999+08:00", "2026-09-07T00:59:59.999Z", true],
  ["2026-09-07T09:00:00.000+08:00", "2026-09-07T01:00:00.000Z", false],
  ["2026-09-07T00:02:00.000+08:00", "2026-09-06T16:02:00.000Z", false],
] as const) {
  checks.push(
    [`${local} window=${expected}`, isCronWindow(new Date(local)) === expected],
    [`${utc} window=${expected}`, isCronWindow(new Date(utc)) === expected],
  );
}

const { crons } = JSON.parse(
  readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"),
);
checks.push([
  "Vercel invokes the existing endpoint once daily at 00:00 UTC (08:00 Ulaanbaatar)",
  crons.filter((c: { path: string }) => c.path === "/api/cj").length === 1 &&
    crons.find((c: { path: string }) => c.path === "/api/cj")?.schedule === "0 0 * * *",
]);
checks.push([
  "Finance email dispatcher runs independently once daily at 01:00 UTC",
  crons.filter((c: { path: string }) => c.path === "/api/reports/dispatch").length === 1 &&
    crons.find((c: { path: string }) => c.path === "/api/reports/dispatch")?.schedule === "0 1 * * *",
]);
// The scheduler's whole hour must be accepted, including month/year boundaries.
for (const date of ["2026-01-01", "2026-10-01", "2026-12-31"]) {
  for (let minute = 0; minute < 60; minute += 1) {
    const instant = new Date(`${date}T00:${String(minute).padStart(2, "0")}:59.999Z`);
    checks.push([`${instant.toISOString()} accepts Hobby scheduling delay`, isCronWindow(instant)]);
  }
}

checks.push(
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
