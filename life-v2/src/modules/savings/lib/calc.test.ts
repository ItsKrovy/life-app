/**
 * Quick validation of demand-account helpers, Golomt table, and TDBM monthly compound.
 * Run: npx tsx src/modules/savings/lib/calc.test.ts
 */
import {
  dailyInterest,
  monthlyCompoundInterest,
  monthlyGrossInterest,
  netAfterTax,
  projectSavings,
  round2,
  termSimpleInterest,
} from "./calc";

const balance = 100_062.62;
const annual = 12.7;
const tax = 10;

const daily = dailyInterest(balance, annual);
const monthGross = monthlyGrossInterest(balance, annual, 31);
const net = netAfterTax(monthGross, tax);

console.log("Daily interest:", daily, "expected ~34.82");
console.log("31-day gross:", monthGross, "expected 1079.42");
console.log("Net after tax:", net, "expected 971.48");

const ok =
  daily === 34.82 &&
  monthGross === 1079.42 &&
  net === 971.48;

console.log(ok ? "✅ Validation PASSED" : "❌ Validation FAILED");

const proj = projectSavings({
  balance,
  birthday: "1998-11-23",
  annualRate: annual,
  taxRate: tax,
  targetRetirementAge: 55,
});
console.log("Age now:", proj.ageNow.toFixed(2));
console.log("Daily now:", proj.dailyInterestNow);
console.log("Final @55:", proj.finalBalance);
console.log("Years to retirement:", proj.yearsToRetirement.toFixed(2));
console.log("Months projected:", proj.months.length);

if (!ok) process.exit(1);

const windowed = projectSavings({
  balance: 0,
  birthday: "1998-11-23",
  annualRate: 0,
  taxRate: 0,
  targetRetirementAge: 55,
  monthlyContribution: 200_000,
  contributionStartDate: "2026-01-01",
  contributionEndDate: "2030-12-31",
  fromDate: new Date(2026, 0, 1),
});

const windowedMonths = windowed.months.filter((m) => m.contribution > 0);
const lastContrib = windowedMonths[windowedMonths.length - 1];
const jan2031 = windowed.months.find((m) => m.date.startsWith("2031-01"));

const windowOk =
  windowed.totalContributions === 12_000_000 &&
  windowedMonths.length === 60 &&
  lastContrib?.date.startsWith("2030-12") === true &&
  (jan2031?.contribution ?? 0) === 0;

console.log(
  "200k/mo Jan 2026–Dec 2030:",
  windowed.totalContributions,
  "over",
  windowedMonths.length,
  "months",
);
console.log(windowOk ? "✅ Contribution window PASSED" : "❌ Contribution window FAILED");

if (!windowOk) process.exit(1);

const golomt12 = termSimpleInterest(0, Array(12).fill(300_000), 18);
const golomt6 = termSimpleInterest(0, Array(6).fill(20_000), 11.5);
const golomt9 = termSimpleInterest(0, Array(9).fill(20_000), 12);
const tableOk =
  golomt12 === 351_000 && golomt6 === 4_025 && golomt9 === 9_000;
console.log("Golomt table interest 12/6/9:", golomt12, golomt6, golomt9);
console.log(tableOk ? "✅ Golomt table PASSED" : "❌ Golomt table FAILED");
if (!tableOk) process.exit(1);

const termYear = projectSavings({
  balance: 0,
  birthday: "2000-01-01",
  annualRate: 18,
  taxRate: 0,
  targetRetirementAge: 27,
  monthlyContribution: 300_000,
  termMonths: 12,
  assumeBonus: true,
  fromDate: new Date(2026, 0, 1),
  untilAge: 27,
});
const dec = termYear.months.find((m) => m.date.startsWith("2026-12"));
const termYearOk =
  dec?.totalContributions === 3_600_000 &&
  dec?.netInterest === 351_000 &&
  dec?.balance === 3_951_000;
console.log(
  "12-month 300k @ 18% payout:",
  dec?.balance,
  "interest",
  dec?.netInterest,
);
console.log(termYearOk ? "✅ Term year PASSED" : "❌ Term year FAILED");
if (!termYearOk) process.exit(1);

const taxed = projectSavings({
  balance: 0,
  birthday: "2000-01-01",
  annualRate: 18,
  taxRate: 10,
  targetRetirementAge: 27,
  monthlyContribution: 300_000,
  termMonths: 12,
  assumeBonus: true,
  fromDate: new Date(2026, 0, 1),
  untilAge: 27,
});
const decTax = taxed.months.find((m) => m.date.startsWith("2026-12"));
const taxedOk = decTax?.netInterest === 315_900 && decTax?.balance === 3_915_900;
console.log("12-month after 10% tax:", decTax?.balance, decTax?.netInterest);
console.log(taxedOk ? "✅ Term tax PASSED" : "❌ Term tax FAILED");
if (!taxedOk) process.exit(1);

const start = 1_300_000;
const monthly = 1.06;
const firstGross = monthlyCompoundInterest(start, monthly);
const firstNet = netAfterTax(firstGross, 10);
const firstGrossOk = firstGross === 13_780;
const firstNetOk = firstNet === 12_402;
console.log("TDBM first month gross/net:", firstGross, firstNet);
console.log(
  firstGrossOk && firstNetOk
    ? "✅ TDBM month interest PASSED"
    : "❌ TDBM month interest FAILED",
);
if (!firstGrossOk || !firstNetOk) process.exit(1);

function compoundMonths(
  principal: number,
  monthlyRate: number,
  n: number,
  taxRate: number,
): number {
  let p = principal;
  for (let i = 0; i < n; i++) {
    const gross = monthlyCompoundInterest(p, monthlyRate);
    p = round2(p + netAfterTax(gross, taxRate));
  }
  return p;
}

const tdbm = projectSavings({
  balance: start,
  birthday: "2000-01-01",
  annualRate: 12.7,
  monthlyRate: monthly,
  taxRate: 10,
  targetRetirementAge: 30,
  termMonths: 24,
  fromDate: new Date(2026, 0, 1),
  untilAge: 30,
});
const jan = tdbm.months.find(
  (m) => m.date.startsWith("2026-01") && m.netInterest > 0,
);
const expected24 = compoundMonths(start, monthly, 24, 10);
const tdbmMonthOk = jan?.netInterest === firstNet && jan?.balance === round2(start + firstNet);
const tdbmTermOk = tdbm.termPayout === expected24 && tdbm.termMonths === 24;
console.log(
  "TDBM Jan 2026:",
  jan?.balance,
  "net",
  jan?.netInterest,
  "term payout",
  tdbm.termPayout,
);
console.log(tdbmMonthOk ? "✅ TDBM first month PASSED" : "❌ TDBM first month FAILED");
console.log(tdbmTermOk ? "✅ TDBM 24-month term PASSED" : "❌ TDBM 24-month term FAILED");
if (!tdbmMonthOk || !tdbmTermOk) process.exit(1);

const untaxed = projectSavings({
  balance: start,
  birthday: "2000-01-01",
  annualRate: 12.7,
  monthlyRate: monthly,
  taxRate: 0,
  targetRetirementAge: 27,
  termMonths: 12,
  fromDate: new Date(2026, 0, 1),
  untilAge: 27,
});
const expected12 = compoundMonths(start, monthly, 12, 0);
const decCompound = untaxed.months.find((m) => m.date.startsWith("2026-12"));
const yearOk = decCompound?.balance === expected12 && untaxed.termPayout === expected12;
console.log("TDBM 12-month no tax:", decCompound?.balance, "expected", expected12);
console.log(yearOk ? "✅ TDBM year compound PASSED" : "❌ TDBM year compound FAILED");
if (!yearOk) process.exit(1);

const bankPrincipal = 1_310_907.25;
const bankDaily = dailyInterest(bankPrincipal, 12.7);
const bankDailyOk = bankDaily === 456.12;
console.log("TDBM daily on 1,310,907.25 @ 12.7%:", bankDaily, "expected 456.12");
console.log(bankDailyOk ? "✅ TDBM daily ACT/365 PASSED" : "❌ TDBM daily ACT/365 FAILED");
if (!bankDailyOk) process.exit(1);

const compoundDaily = projectSavings({
  balance: bankPrincipal,
  birthday: "1998-11-23",
  annualRate: 12.7,
  monthlyRate: 1.06,
  taxRate: 10,
  targetRetirementAge: 55,
  termMonths: 24,
  fromDate: new Date(2026, 8, 7),
});
const compoundDailyOk = compoundDaily.dailyInterestNow === 456.12;
console.log(
  "Compound dashboard daily:",
  compoundDaily.dailyInterestNow,
  "expected 456.12 (not month-rate/30)",
);
console.log(
  compoundDailyOk
    ? "✅ Compound daily matches bank PASSED"
    : "❌ Compound daily matches bank FAILED",
);
if (!compoundDailyOk) process.exit(1);
