import { createModuleStore } from "@/lib/module-store";

export type FinanceData = {
  version: 1;
  updatedAt: string;
  youtubeEarningsUsd: number | null;
};

function defaultValue(): FinanceData {
  return { version: 1, updatedAt: "", youtubeEarningsUsd: null };
}

export const financeStore = createModuleStore<FinanceData>({
  id: "finance",
  title: "Цалингийн тооцоо",
  blobPath: "finance/data.json",
  localKey: "life:finance-v1",
  defaultValue,
  normalize: (raw) => {
    if (!raw || typeof raw !== "object") return defaultValue();
    const data = raw as Partial<FinanceData>;
    return {
      version: 1,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
      youtubeEarningsUsd: typeof data.youtubeEarningsUsd === "number"
        && Number.isFinite(data.youtubeEarningsUsd) && data.youtubeEarningsUsd >= 0
        ? data.youtubeEarningsUsd : null,
    };
  },
  getUpdatedAt: (data) => data.updatedAt,
});
