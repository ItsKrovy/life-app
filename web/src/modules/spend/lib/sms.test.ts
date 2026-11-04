/**
 * Run: npx tsx src/modules/spend/lib/sms.test.ts
 */
import { format, startOfDay } from "date-fns";
import { createDefaultAppData, type AppData, type RevenueEntry } from "../types";
import {
  applyDebitSms,
  applySms,
  cycleEndDateFromPayday,
  isCreditMessage,
  isDebitMessage,
  isGoogleCreditRemarks,
  isLoanPaymentRemarks,
  isOwnAccountTransfer,
  isSavingsOrSelfTaxRemarks,
  parseCredit,
  parseDebit,
  smsKeyFromMessage,
} from "./sms";
import { invertSpendable } from "./apply-expense";
import { hardLimitFromBalance, latestRevenue, survivalSnapshot } from "./revenue";
import { spendableAmount } from "./savings";
import { applySelfTaxOnDelete, collectSelfTax, resolveSelfTax, selfTaxOnAmount } from "./selfTax";
import { isSavingsExpense, isSelfTaxExpense } from "../types";

const OWN_ACCOUNT =
  '110*****02 has been debited with 10,000.00. Date: 2026-08-23. Remarks: OORIIN DANS KHOOR Balance: 351,878.57,';
const MERCHANT =
  '110*****02 has been debited with 10,000.00. Date: 2026-08-23. Remarks: POS UB PAY Balance: 351,878.57,';
const MONPAPOS =
  '110*****02 has been debited with 12,000.00. Date: 2026-08-23. Remarks: MONPAPOS Balance: 351,878.57,';
const SELF_TAX_PAY =
  '110*****02 has been debited with 3,000.00. Date: 2026-08-23. Remarks: OORIIN DANS KHOOR Balance: 351,878.57,';
const SALARY_THEN_DEBIT =
  '110*****02 has been debited with 10,000.00. Date: 2026-08-23. Remarks: POS UB PAY Balance: 2,351,878.57,';
const GOOGLE_CREDIT =
  '110*****02 has been credited with 2,400,000.00. Date: 2026-08-23. Remarks: GOOGLE Balance: 2,400,000.00,';
const GOOGLE_CREDIT_LEFTOVER =
  '110*****02 has been credited with 2,400,000.00. Date: 2026-08-23. Remarks: GOOGLE PAYROLL Balance: 2,450,123.45,';
const GOOGLE_LOWER =
  '110*****02 has been credited with 2,400,000.00. Date: 2026-08-23. Remarks: Google Balance: 2,400,000.00,';
const OTHER_CREDIT =
  '110*****02 has been credited with 50,000.00. Date: 2026-08-23. Remarks: CASH BACK Balance: 1,050,000.00,';
const GOOGLE_DEBIT =
  '110*****02 has been debited with 12,000.00. Date: 2026-08-23. Remarks: GOOGLE PLAY Balance: 988,000.00,';
const TO_SAVING =
  '110*****02 has been debited with 150,000.00. Date: 2026-08-23. Remarks: to saving Balance: 850,000.00,';
const TO_SAVINGS =
  '110*****02 has been debited with 3,000.00. Date: 2026-08-23. Remarks: transfer to savings Balance: 847,000.00,';

const parsedOwn = parseDebit(OWN_ACCOUNT);
const parsedMerchant = parseDebit(MERCHANT);
const parsedSelfTax = parseDebit(SELF_TAX_PAY);
const parsedSalary = parseDebit(SALARY_THEN_DEBIT);
const now = new Date("2026-08-23T12:00:00.000Z");
const today = format(startOfDay(now), "yyyy-MM-dd");

function cycle(amount: number, extra?: Partial<AppData["revenue"]>): AppData {
  const entry: RevenueEntry = {
    id: "rev1",
    amount,
    receivedOn: "2026-08-01",
    createdAt: "2026-08-01T00:00:00.000Z",
  };
  return {
    ...createDefaultAppData(),
    revenue: {
      payday: 22,
      entries: [entry],
      endDate: "2026-08-31",
      spendFrom: "2026-08-01",
      setupMode: "balance",
      saveThisMonth: false,
      savePercent: 15,
      ...extra,
    },
    updatedAt: "2026-08-01T00:00:00.000Z",
  };
}

const own = applyDebitSms(cycle(1_000_000), parsedOwn!, OWN_ACCOUNT, now);
const ownSnap = survivalSnapshot(own.data.revenue, own.data.expenses, now);
const ownAgain = applyDebitSms(own.data, parsedOwn!, OWN_ACCOUNT, now);

const merchant = applyDebitSms(cycle(1_000_000), parsedMerchant!, MERCHANT, now);
const merchantSnap = survivalSnapshot(merchant.data.revenue, merchant.data.expenses, now);
const withSave = cycle(1_000_000, { saveThisMonth: true });
const saved = applyDebitSms(withSave, parsedMerchant!, MERCHANT, now);
const savedSnap = survivalSnapshot(saved.data.revenue, saved.data.expenses, now);

const tax = selfTaxOnAmount(10_000);
const pot = collectSelfTax(resolveSelfTax(), 10_000);
const reversed = applySelfTaxOnDelete(
  pot,
  {
    id: "e",
    amount: 10_000,
    category: "other",
    note: "x",
    date: today,
    createdAt: now.toISOString(),
    taxedAmount: 10_000,
  },
  true,
);
const kept = applySelfTaxOnDelete(
  pot,
  {
    id: "e",
    amount: 10_000,
    category: "other",
    note: "x",
    date: today,
    createdAt: now.toISOString(),
    taxedAmount: 10_000,
  },
  false,
);
const paidPot = applySelfTaxOnDelete(
  resolveSelfTax({ accrued: 0, rate: 15 }),
  {
    id: "e",
    amount: 10_000,
    category: "other",
    note: "x",
    date: today,
    createdAt: now.toISOString(),
    taxedAmount: 10_000,
  },
  true,
);

const invertTarget = 361_878;
const inverted = invertSpendable(invertTarget, {
  payday: 22,
  entries: [],
  saveThisMonth: true,
  savePercent: 15,
});

const ended = cycle(1_000_000, { endDate: "2026-08-22" });
ended.selfTax = { accrued: 3_000, rate: 15 };
const gap = applyDebitSms(ended, parsedOwn!, OWN_ACCOUNT, now);
const gapAgain = applyDebitSms(gap.data, parsedOwn!, OWN_ACCOUNT, now);
const gapMerchant = applyDebitSms(ended, parsedMerchant!, MERCHANT, now);

const withAccrued = cycle(1_000_000);
withAccrued.selfTax = { accrued: 3_000, rate: 15 };
const selfTaxSms = applyDebitSms(withAccrued, parsedSelfTax!, SELF_TAX_PAY, now);

const paidInApp = cycle(1_000_000);
paidInApp.selfTax = { accrued: 0, rate: 15 };
paidInApp.expenses = [
  {
    id: "st1",
    amount: 3_000,
    category: "self_tax",
    kind: "self_tax",
    note: "Self-tax paid to savings",
    date: today,
    createdAt: now.toISOString(),
  },
];
const linkedPay = applyDebitSms(paidInApp, parsedSelfTax!, SELF_TAX_PAY, now);

const salaryInflate = applyDebitSms(
  cycle(1_000_000),
  parsedSalary!,
  SALARY_THEN_DEBIT,
  now,
);

const parsedMonpapos = parseDebit(MONPAPOS);
const ignored = applyDebitSms(cycle(1_000_000), parsedMonpapos!, MONPAPOS, now);
const paused = cycle(1_000_000);
paused.settings = { ...paused.settings, trackingEnabled: false };
const trackingOff = applyDebitSms(paused, parsedMerchant!, MERCHANT, now);

const parsedGoogle = parseCredit(GOOGLE_CREDIT);
const parsedGoogleLeft = parseCredit(GOOGLE_CREDIT_LEFTOVER);
const parsedToSaving = parseDebit(TO_SAVING);
const parsedToSavings = parseDebit(TO_SAVINGS);

const prior = cycle(1_000_000);
prior.selfTax = { accrued: 3_000, rate: 10 };
prior.loans = [
  {
    id: "loan-pending",
    amount: 80_000,
    dueDate: "2026-08-30",
    note: "Bank",
    createdAt: "2026-08-01T00:00:00.000Z",
  },
];
prior.expenses = [
  {
    id: "e1",
    amount: 20_000,
    category: "food",
    note: "lunch",
    date: "2026-08-10",
    createdAt: "2026-08-10T12:00:00.000Z",
    taxedAmount: 20_000,
  },
];
const googleCycle = applySms(prior, GOOGLE_CREDIT, now);
const googleSnap = survivalSnapshot(
  googleCycle.data.revenue,
  googleCycle.data.expenses,
  now,
);
const googleAgain = applySms(googleCycle.data, GOOGLE_CREDIT, now);
const googleLower = applySms(cycle(1_000_000), GOOGLE_LOWER, now);
const otherCredit = applySms(cycle(1_000_000), OTHER_CREDIT, now);
const googleDebit = applySms(cycle(1_000_000), GOOGLE_DEBIT, now);
const googleClosed = applySms(ended, GOOGLE_CREDIT, now);
const googlePaused = applySms(paused, GOOGLE_CREDIT, now);
const googleLeftover = applySms(cycle(1_000_000), GOOGLE_CREDIT_LEFTOVER, now);
const CASHBACK_AFTER_SPEND =
  "110*****02 has been credited with 50,000.00. Date: 2026-08-23. Remarks: CASH BACK Balance: 401,878.57,";
const cashback = applySms(merchant.data, CASHBACK_AFTER_SPEND, now);
const cashbackSnap = survivalSnapshot(
  cashback.data.revenue,
  cashback.data.expenses,
  now,
);
const cashbackAgain = applySms(cashback.data, CASHBACK_AFTER_SPEND, now);

function reservedBill(): AppData {
  const data = cycle(1_000_000);
  data.expenses = [
    {
      id: "res1",
      amount: 10_000,
      category: "bills",
      kind: "reserved",
      note: "Electricity",
      date: "2026-08-23",
      createdAt: "2026-08-23T00:00:00.000Z",
      billId: "bill-power",
      billOccurrenceId: '["bill-power","2026-08-23"]',
    },
  ];
  return data;
}
const ownAgainstReserve = applyDebitSms(reservedBill(), parsedOwn!, OWN_ACCOUNT, now);
const merchantAgainstReserve = applyDebitSms(reservedBill(), parsedMerchant!, MERCHANT, now);
const essentialDebit = applyDebitSms(cycle(1_000_000), parsedMerchant!, MERCHANT, now, {
  billId: "bill-power",
  occurrenceId: '["bill-power","2026-08-23"]',
  name: "Electricity",
  dueDate: "2026-08-23",
  essential: true,
  matchedBy: "name",
});

const toSaving = applyDebitSms(cycle(1_000_000), parsedToSaving!, TO_SAVING, now);
const toSavingSnap = survivalSnapshot(
  toSaving.data.revenue,
  toSaving.data.expenses,
  now,
);
const toSavings = applyDebitSms(cycle(1_000_000), parsedToSavings!, TO_SAVINGS, now);
const monpaposSnap = survivalSnapshot(
  ignored.data.revenue,
  ignored.data.expenses,
  now,
);

const checks: Array<[string, boolean]> = [
  ["sample is a debit", isDebitMessage(OWN_ACCOUNT)],
  ["credit is not a debit", !isDebitMessage("has been credited with 10.00")],
  ["parses amount", parsedOwn?.amount === 10000],
  ["parses date", parsedOwn?.date === "2026-08-23"],
  ["parses remarks", parsedOwn?.remarks === "OORIIN DANS KHOOR"],
  ["parses balance", parsedOwn?.balance === 351878.57],
  ["sms keys are stable", smsKeyFromMessage(OWN_ACCOUNT) === smsKeyFromMessage(`  ${OWN_ACCOUNT}  `)],
  ["own-account is a transfer", isOwnAccountTransfer(parsedOwn!.remarks)],
  ["merchant is not a transfer", !isOwnAccountTransfer(parsedMerchant!.remarks)],
  ["own-account logs savings", Boolean(own.expense && isSavingsExpense(own.expense))],
  [
    "own-account does not attach to a reserved bill",
    ownAgainstReserve.expense?.kind === "savings"
      && ownAgainstReserve.expense.id !== "res1"
      && ownAgainstReserve.data.expenses.some(
        (expense) => expense.id === "res1" && expense.kind === "reserved" && !expense.smsKey,
      ),
  ],
  [
    "same-day merchant links the reserved bill",
    merchantAgainstReserve.expense?.id === "res1"
      && merchantAgainstReserve.expense.kind === "reserved"
      && Boolean(merchantAgainstReserve.expense.smsKey)
      && merchantAgainstReserve.data.expenses.length === 1,
  ],
  [
    "essential debit is reserved and settles the bill",
    essentialDebit.expense?.kind === "reserved"
      && essentialDebit.expense.category === "bills"
      && essentialDebit.billPayment?.billId === "bill-power"
      && essentialDebit.billPayment.amount === 10_000,
  ],
  ["own-account is not taxed", own.data.selfTax.accrued === 0],
  ["own-account remaining matches bank", ownSnap.remaining === 351879],
  ["own-account duplicate is a no-op", ownAgain.duplicate && ownAgain.data.expenses.length === 1],
  ["merchant adds the expense", merchant.expense?.amount === 10000 && merchant.expense?.note === "POS UB PAY"],
  ["merchant expense date from sms", merchant.expense?.date === "2026-08-23"],
  ["merchant remaining matches bank", merchantSnap.remaining === 351879],
  ["merchant collects self-tax", merchant.data.selfTax.accrued === tax],
  ["does not archive / new cycle", merchant.data.revenue.entries.length === 1 && merchant.data.archives.length === 0],
  ["remaining with 15% savings still matches bank", savedSnap.remaining === 351879],
  ["invert spendable with savings", spendableAmount(inverted, { saveThisMonth: true, savePercent: 15 }) === invertTarget],
  ["reverse subtracts accrued", reversed.accrued === 0],
  ["no reverse keeps accrued", kept.accrued === tax],
  ["reverse after paid adds back", paidPot.accrued === tax],
  ["closed cycle skips own-account sms", gap.skipped === "awaiting_cycle" && gap.data.expenses.length === 0],
  ["closed cycle does not tax", gap.data.selfTax.accrued === 3_000],
  ["closed cycle does not retarget", latestRevenue(gap.data.revenue)?.amount === 1_000_000],
  ["closed cycle remembers sms key", (gap.data.seenSmsKeys ?? []).length === 1],
  ["closed cycle retry is duplicate", gapAgain.duplicate === true],
  ["closed cycle skips merchant too", gapMerchant.skipped === "awaiting_cycle" && gapMerchant.data.selfTax.accrued === 3_000],
  ["own-account matching accrued pays self-tax", Boolean(selfTaxSms.expense && isSelfTaxExpense(selfTaxSms.expense))],
  ["self-tax sms clears the pot", selfTaxSms.data.selfTax.accrued === 0],
  ["self-tax sms is not extra tax", selfTaxSms.data.expenses.length === 1],
  ["in-app self-tax payment links sms", linkedPay.expense?.id === "st1" && linkedPay.expense?.smsKey != null],
  ["linked sms does not add a second row", linkedPay.data.expenses.length === 1],
  ["linked sms does not tax again", linkedPay.data.selfTax.accrued === 0],
  ["salary-sized bank does not inflate cycle", latestRevenue(salaryInflate.data.revenue)?.amount === 1_000_000],
  ["MONPAPOS remarks are loan payments", isLoanPaymentRemarks("MONPAPOS")],
  ["MONPAPOS sms is recorded outside spending", ignored.expense?.kind === "loan" && ignored.data.expenses.length === 1],
  ["MONPAPOS sms is remembered", Boolean(ignored.expense?.smsKey)],
  ["MONPAPOS does not collect self-tax", ignored.data.selfTax.accrued === 0],
  ["MONPAPOS remaining matches bank", monpaposSnap.remaining === 351879],
  [
    "MONPAPOS rebuilds daily limit from remaining",
    ignored.data.budget.dailyLimit === hardLimitFromBalance(351879, "2026-08-31", now),
  ],
  ["plain saving remarks are transfers", isSavingsOrSelfTaxRemarks("saving") && isSavingsOrSelfTaxRemarks("to saving")],
  ["to savings remarks are transfers", isSavingsOrSelfTaxRemarks("transfer to savings")],
  ["to saving sms is recorded", toSaving.expense?.kind === "savings" && toSaving.data.expenses.length === 1],
  ["to saving does not collect self-tax", toSaving.data.selfTax.accrued === 0],
  ["to saving remaining matches bank", toSavingSnap.remaining === 850_000],
  ["to savings sms is recorded", toSavings.expense?.kind === "savings" && toSavings.data.expenses.length === 1],
  ["tracking off skips merchant sms", trackingOff.skipped === "tracking_off" && trackingOff.data.expenses.length === 0],
  ["tracking off remembers sms key", (trackingOff.data.seenSmsKeys ?? []).length === 1],
  [
    "tracking off remaining matches bank",
    survivalSnapshot(trackingOff.data.revenue, trackingOff.data.expenses, now).remaining === 351879,
  ],
  [
    "tracking off rebuilds daily limit",
    trackingOff.data.budget.dailyLimit === hardLimitFromBalance(351879, "2026-08-31", now),
  ],
  ["GOOGLE credit parses", parsedGoogle?.amount === 2_400_000 && parsedGoogle?.remarks === "GOOGLE"],
  ["GOOGLE leftover parses balance", parsedGoogleLeft?.balance === 2_450_123.45],
  ["GOOGLE remarks match capitalized only", isGoogleCreditRemarks("GOOGLE PAYROLL") && !isGoogleCreditRemarks("Google")],
  ["GOOGLE credit is a credit", isCreditMessage(GOOGLE_CREDIT) && !isDebitMessage(GOOGLE_CREDIT)],
  ["GOOGLE credit starts a cycle", googleCycle.startedCycle === true && googleCycle.expense === null],
  ["GOOGLE credit archives the old cycle", googleCycle.data.archives.length === 1],
  ["GOOGLE credit live expenses are empty", googleCycle.data.expenses.length === 0],
  ["GOOGLE credit start amount is bank balance", latestRevenue(googleCycle.data.revenue)?.amount === 2_400_000],
  ["GOOGLE credit end date is next payday", googleCycle.data.revenue.endDate === cycleEndDateFromPayday(22, now)],
  ["weekday 22nd stays the 22nd", cycleEndDateFromPayday(22, new Date(2026, 7, 23)) === "2026-09-22"],
  ["Saturday 22nd rolls to Monday 24th", cycleEndDateFromPayday(22, new Date(2026, 6, 22)) === "2026-08-24"],
  ["Sunday 22nd rolls to Monday 23rd", cycleEndDateFromPayday(22, new Date(2026, 9, 22)) === "2026-11-23"],
  ["late credit on Monday still ends next month", cycleEndDateFromPayday(22, new Date(2026, 7, 24)) === "2026-09-22"],
  ["GOOGLE credit does not auto-save", googleCycle.data.revenue.saveThisMonth === false],
  ["GOOGLE credit does not auto-pay self-tax", googleCycle.data.selfTax.accrued === 3_000],
  ["GOOGLE credit drops pending loans", googleCycle.data.loans.length === 0],
  ["GOOGLE credit turns tracking on", googleCycle.data.settings.trackingEnabled === true],
  ["GOOGLE credit remaining is the bank balance", googleSnap.remaining === 2_400_000],
  ["GOOGLE credit retry is a no-op", googleAgain.duplicate === true && googleAgain.data.archives.length === 1],
  ["lowercase google credit is not a new cycle", googleLower.startedCycle !== true && googleLower.data.archives.length === 0],
  ["lowercase google credit adjusts remaining", latestRevenue(googleLower.data.revenue)?.amount === 2_400_000],
  ["other credit is not a new cycle", otherCredit.startedCycle !== true && otherCredit.skipped === "credit"],
  ["other credit remaining matches bank", survivalSnapshot(otherCredit.data.revenue, otherCredit.data.expenses, now).remaining === 1_050_000],
  [
    "other credit rebuilds daily limit",
    otherCredit.data.budget.dailyLimit === hardLimitFromBalance(1_050_000, "2026-08-31", now),
  ],
  ["other credit does not log spend", otherCredit.expense === null && otherCredit.data.expenses.length === 0],
  ["GOOGLE debit is spend not a new cycle", googleDebit.startedCycle !== true && googleDebit.expense?.note === "GOOGLE PLAY"],
  ["closed cycle GOOGLE credit starts anyway", googleClosed.startedCycle === true && googleClosed.skipped == null],
  ["tracking off GOOGLE credit starts anyway", googlePaused.startedCycle === true && googlePaused.data.settings.trackingEnabled === true],
  ["GOOGLE credit uses leftover bank balance", latestRevenue(googleLeftover.data.revenue)?.amount === 2_450_123],
  ["cashback after spend is a credit", cashback.skipped === "credit" && cashback.expense === null],
  ["cashback remaining matches bank", cashbackSnap.remaining === 401879],
  ["cashback keeps the spend row", cashback.data.expenses.length === 1],
  [
    "cashback rebuilds daily limit from remaining",
    cashback.data.budget.dailyLimit === hardLimitFromBalance(401879, "2026-08-31", now),
  ],
  ["cashback retry is a no-op", cashbackAgain.duplicate === true],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, {
      remaining: merchantSnap.remaining,
      ownRemaining: ownSnap.remaining,
      savedRemaining: savedSnap.remaining,
      inverted,
      invertedSpendable: spendableAmount(inverted, { saveThisMonth: true, savePercent: 15 }),
      reversed: reversed.accrued,
      kept: kept.accrued,
      paidPot: paidPot.accrued,
      tax,
      gapSkipped: gap.skipped,
      selfTaxKind: selfTaxSms.expense?.kind,
      selfTaxAccrued: selfTaxSms.data.selfTax.accrued,
      salaryStart: latestRevenue(salaryInflate.data.revenue)?.amount,
      googleEnd: googleCycle.data.revenue.endDate,
      googleAmount: latestRevenue(googleCycle.data.revenue)?.amount,
      toSavingRemaining: toSavingSnap.remaining,
      googleSkipped: googleLower.skipped,
    });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ sms / self-tax checks passed");
