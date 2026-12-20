import { estimateSalary, type SalaryRate } from "../../finance/lib/salary";

export const SALARY_LOGS_PATH = "spend/salary-logs.json";

export type SalaryLog = {
  id: string;
  month: string;
  grossUsd: number;
  incomeRate: SalaryRate | null;
  receipt: { amountMnt: number; lockedAt: string } | null;
};

export type SalaryLogs = { entries: SalaryLog[] };

export const emptySalaryLogs = (): SalaryLogs => ({ entries: [] });
export const isSalaryMonth = (month: string) => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month);
export const isSalaryAmount = (amount: unknown): amount is number =>
  typeof amount === "number" && amount >= 0 &&
  Number.isSafeInteger(Math.round(amount * 100)) && Math.round(amount * 100) / 100 === amount;

function validateEntry(input: unknown): SalaryLog {
  if (!input || typeof input !== "object") throw new Error("Төлбөрийн дугаар хүчингүй болсон.");
  const { id, month, grossUsd, incomeRate, receipt } = input as SalaryLog;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(id) ||
      typeof month !== "string" || !isSalaryMonth(month) || !isSalaryAmount(grossUsd) ||
      (incomeRate !== null && (!incomeRate || !Number.isFinite(incomeRate.rate) || incomeRate.rate <= 0 ||
        typeof incomeRate.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(incomeRate.date) ||
        !Number.isSafeInteger(estimateSalary(grossUsd, incomeRate).netMnt))) ||
      (receipt !== null && (!receipt || !isSalaryAmount(receipt.amountMnt) ||
        typeof receipt.lockedAt !== "string" || !Number.isFinite(Date.parse(receipt.lockedAt))))) {
    throw new Error("Төлбөрийн дугаар хүчингүй болсон.");
  }
  return {
    id, month, grossUsd,
    incomeRate: incomeRate && { rate: incomeRate.rate, date: incomeRate.date },
    receipt: receipt && { amountMnt: receipt.amountMnt, lockedAt: receipt.lockedAt },
  };
}

export function validateSalaryLogs(input: unknown): SalaryLogs {
  const entries = (input as Partial<SalaryLogs> | null)?.entries;
  if (!Array.isArray(entries)) throw new Error("Ажил цалингийн бүртгэл хүчингүй болсон.");
  const normalized = entries.map(validateEntry);
  if (new Set(normalized.map((entry) => entry.id)).size !== normalized.length) {
    throw new Error("Нийт цалингийн дугаарыг давтах.");
  }
  return { entries: normalized };
}

export function validateSalaryTransition(previous: SalaryLogs, next: SalaryLogs) {
  const incoming = new Map(next.entries.map((entry) => [entry.id, entry]));
  for (const entry of previous.entries) {
    const replacement = incoming.get(entry.id);
    if (entry.receipt && JSON.stringify(entry) !== JSON.stringify(replacement)) {
      throw new Error("Бүртгэгдсэн цалингийн тэмдэглэлийг өөрчлөх боломжгүй.");
    }
    if (!replacement) throw new Error("Төлбөрийн тэмдэглэлийг устгах боломжгүй.");
  }
}

export function mergeSalaryLogs({ base, local, remote }: {
  base: SalaryLogs | null;
  local: SalaryLogs;
  remote: SalaryLogs;
}): SalaryLogs {
  const before = new Map(base?.entries.map((entry) => [entry.id, entry]));
  const merged = new Map(remote.entries.map((entry) => [entry.id, entry]));
  for (const entry of local.entries) {
    const saved = merged.get(entry.id);
    if (!saved || (!saved.receipt && JSON.stringify(before.get(entry.id)) !== JSON.stringify(entry))) {
      merged.set(entry.id, entry);
    }
  }
  return { entries: [...merged.values()] };
}

export function salaryLogTotals(entries: SalaryLog[]) {
  const paidMonths = new Set<string>();
  let receivedCents = 0;
  let estimatedUsdCents = 0;
  let estimatedMnt = 0;
  let priced = 0;
  let pending = 0;
  for (const entry of entries) {
    const estimate = estimateSalary(entry.grossUsd, entry.incomeRate);
    estimatedUsdCents += Math.round(estimate.netUsd * 100);
    if (estimate.netMnt !== null) {
      priced++;
      estimatedMnt += estimate.netMnt;
    }
    if (entry.receipt) {
      receivedCents += Math.round(entry.receipt.amountMnt * 100);
      paidMonths.add(entry.month);
    } else {
      pending++;
    }
  }
  return {
    receivedMnt: receivedCents / 100,
    averageMnt: paidMonths.size ? receivedCents / 100 / paidMonths.size : null,
    months: paidMonths.size,
    pending,
    estimatedUsd: estimatedUsdCents / 100,
    estimatedMnt: priced > 0 && priced === entries.length ? estimatedMnt : null,
  };
}

export function projectSalaryLogs(entries: SalaryLog[]) {
  return {
    entries: entries.map((entry) => {
      const { netUsd, netMnt } = estimateSalary(entry.grossUsd, entry.incomeRate);
      return {
        id: entry.id, month: entry.month, grossUsd: entry.grossUsd,
        estimatedUsd: netUsd, estimatedMnt: netMnt, receivedMnt: entry.receipt?.amountMnt ?? null,
      };
    }),
    totals: salaryLogTotals(entries),
  };
}
