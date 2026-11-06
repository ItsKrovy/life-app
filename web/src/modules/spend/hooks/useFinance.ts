import { setIncomeBetFlag } from '../lib/income-bet';
import { format, startOfDay } from "date-fns";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type {
  AppData,
  AppSettings,
  Budget,
  CategoryId,
  Category,
  Expense,
  RevenueConfig,
  SyncStatus,
} from "../types";
import {
  isSavingsExpense,
  isSelfTaxExpense,
  isTrackingEnabled,
} from "../types";
import {
  clearAllData,
  getLastSyncError,
  getSyncStatus,
  peekLocalAppData,
  pullFromCloud,
  pushToCloud,
  subscribeSyncStatus,
  updateAppData,
} from "../lib/storage";
import { applyNewBalance } from "../lib/archive";
import { resetSpendWindow, restoreSpendWindow } from "../lib/reset-window";
import { spendStore } from "../lib/store";
import {
  latestRevenue,
  recalculateHardLimit,
} from "../lib/revenue";
import {
  resolveSavePercent,
  upsertCycleSavings,
} from "../lib/savings";
import { addExpense } from "../lib/apply-expense";
import { requestBalanceRefresh } from "../lib/refresh-balance.functions";
import {
  applySelfTaxOnDelete,
  applySelfTaxOnUpdate,
  resolveSelfTax,
} from "../lib/selfTax";
import { createLoan } from "../lib/loans";
import { createWish } from "../lib/wishes";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { linkExpenseToBill } from "../lib/link-expense-bill";
import { markExpenseAsSavings } from "../lib/reclassify-expense";
import { recordExpenseRefund, setExpenseRefunded } from "../lib/refund-expense";
import { setIncomeRecovered } from "../lib/recover-expense";
import { saveCategory, deleteCategory } from '../lib/categories';

function uid(): string {
  return crypto.randomUUID();
}

function useStoreMutation<TArg = void, TResult = void>(
  fn: (arg: TArg) => Promise<TResult>
) {
  const [isPending, setIsPending] = useState(false);
  const inflight = useRef<Promise<TResult> | null>(null);
  const mutateAsync = useCallback(
    (arg?: TArg) => {
      // The button stays enabled until the next paint, so a double tap
      // would otherwise log the same expense two or three times.
      if (inflight.current) return inflight.current;
      setIsPending(true);
      const run = fn(arg as TArg).finally(() => {
        inflight.current = null;
        setIsPending(false);
      });
      inflight.current = run;
      return run;
    },
    [fn]
  );
  return { mutateAsync, isPending };
}

const subscribeHydrated = () => () => {};
const getHydratedClient = () => true;
const getHydratedServer = () => false;

export function useAppData() {
  const data = useSyncExternalStore(
    spendStore.subscribe,
    spendStore.get,
    spendStore.getServer
  );
  const hydrated = useSyncExternalStore(
    subscribeHydrated,
    getHydratedClient,
    getHydratedServer
  );
  return {
    data,
    isPending: !hydrated,
    isLoading: !hydrated,
  };
}

export function useSyncState(): { status: SyncStatus; error: string | null } {
  const status = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatus,
    (): SyncStatus => "local"
  );
  const error = useSyncExternalStore(
    subscribeSyncStatus,
    getLastSyncError,
    (): string | null => null
  );
  return { status, error };
}

export function useExpenses() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.expenses ?? [],
  };
}

export function useSelfTax() {
  const q = useAppData();
  return {
    ...q,
    data: q.data ? resolveSelfTax(q.data.selfTax) : resolveSelfTax(),
  };
}

export function useAddExpense() {
  return useStoreMutation(
    async (input: {
      amount: number;
      category: CategoryId;
      note: string;
      date: string;
    }) => {
      let result!: { expense: Expense; selfTaxAccrued: number };
      await updateAppData((d) => {
        if (!isTrackingEnabled(d.settings)) {
          throw new Error("Tracking is off — expenses are not recorded");
        }
        const added = addExpense(d, {
          amount: input.amount,
          category: input.category,
          note: input.note,
          date: input.date,
          id: uid(),
        });
        result = {
          expense: added.expense,
          selfTaxAccrued: added.data.selfTax.accrued,
        };
        return added.data;
      });
      return result;
    }
  );
}

export function useLinkExpenseToBill() {
  return useStoreMutation(async (input: {
    id: string; amount: number; category: CategoryId; note: string; date: string;
    billId: string; dueDate: string;
  }) => {
    const bills = subscriptionsStore.get();
    const bill = bills.bills.find((b) => b.id === input.billId);
    if (!bill || bill.paused || bill.nextDue !== input.dueDate) {
      throw new Error("This bill changed. Select it again.");
    }
    const nextBills = recordPayment(bills, bill.id, input.amount, input.date, input.dueDate, bill.conversion);
    if (nextBills === bills) throw new Error("This bill is already paid.");
    await updateAppData((data) => linkExpenseToBill(data, input, bill));
    subscriptionsStore.set(nextBills);
    return input.id;
  });
}

export function useUpdateExpense() {
  return useStoreMutation(
    async (input: {
      id: string;
      amount: number;
      category: CategoryId;
      note: string;
      date: string;
    }) => {
      await updateAppData((d) => {
        const existing = d.expenses.find((e) => e.id === input.id);
        if (!existing) return d;
        const patched: Expense = {
          ...existing,
          amount: input.amount,
          category: input.category,
          note: input.note.trim(),
          date: input.date,
        };
        const { selfTax, taxedAmount } = applySelfTaxOnUpdate(
          resolveSelfTax(d.selfTax),
          existing,
          input.amount,
          patched
        );
        return {
          ...d,
          selfTax,
          expenses: d.expenses.map((e) =>
            e.id === input.id ? { ...patched, taxedAmount } : e
          ),
        };
      });
      return input.id;
    }
  );
}

export function useMarkExpenseAsSavings() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((data) => markExpenseAsSavings(data, id));
    return id;
  });
}

export function useSetExpenseRefunded() {
  return useStoreMutation(async ({ id, refunded, amount }: { id: string; refunded: boolean; amount?: number }) => {
    await updateAppData((data) => refunded
      ? recordExpenseRefund(data, id, amount ?? NaN)
      : setExpenseRefunded(data, id, false));
    return id;
  });
}

export function useSetIncomeBetFlag() {
  return useStoreMutation(async ({ transactionId, flagged }: { transactionId: string; flagged: boolean }) => {
    await updateAppData((data) => setIncomeBetFlag(data, transactionId, flagged));
  });
}

export function useSetIncomeRecovered() {
  return useStoreMutation(async ({ transactionId, recovered }: { transactionId: string; recovered: boolean }) => {
    await updateAppData((data) => setIncomeRecovered(data, transactionId, recovered));
  });
}

export function useDeleteExpense() {
  return useStoreMutation(
    async (input: { id: string; reverseSelfTax?: boolean }) => {
      const { id } = input;
      const reverseSelfTax = input.reverseSelfTax !== false;
      await updateAppData((d) => {
        const removed = d.expenses.find((e) => e.id === id);
        const expenses = d.expenses.filter((e) => e.id !== id);
        const selfTax = removed
          ? applySelfTaxOnDelete(
              resolveSelfTax(d.selfTax),
              removed,
              reverseSelfTax,
            )
          : resolveSelfTax(d.selfTax);
        const latest = latestRevenue(d.revenue);
        const turningOffCurrentSavings = Boolean(
          removed &&
            isSavingsExpense(removed) &&
            latest &&
            removed.revenueEntryId === latest.id &&
            d.revenue.saveThisMonth
        );
        const turningOffCycleSelfTax = Boolean(
          removed &&
            isSelfTaxExpense(removed) &&
            latest &&
            removed.revenueEntryId === latest.id &&
            (d.revenue.selfTaxDeducted ?? 0) > 0
        );
        if (
          (!turningOffCurrentSavings && !turningOffCycleSelfTax) ||
          !latest ||
          !d.revenue.endDate
        ) {
          return { ...d, expenses, selfTax };
        }
        const revenue: RevenueConfig = {
          ...d.revenue,
          saveThisMonth: turningOffCurrentSavings
            ? false
            : d.revenue.saveThisMonth,
          selfTaxDeducted: turningOffCycleSelfTax
            ? undefined
            : d.revenue.selfTaxDeducted,
        };
        const nextSelfTax =
          turningOffCycleSelfTax && removed
            ? { ...selfTax, accrued: selfTax.accrued + removed.amount }
            : selfTax;
        const dailyLimit = recalculateHardLimit(
          latest.amount,
          d.revenue.endDate,
          revenue,
          expenses
        );
        return {
          ...d,
          expenses,
          selfTax: nextSelfTax,
          revenue,
          budget: {
            ...d.budget,
            dailyLimit,
            updatedAt: new Date().toISOString(),
          },
        };
      });
      return id;
    }
  );
}

export function useBudget() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.budget,
  };
}

export function useSetBudget() {
  return useStoreMutation(
    async (input: { dailyLimit: number; monthlyLimit?: number }) => {
      const budget: Budget = {
        dailyLimit: input.dailyLimit,
        monthlyLimit: input.monthlyLimit,
        updatedAt: new Date().toISOString(),
      };
      await updateAppData((d) => ({ ...d, budget }));
      return budget;
    }
  );
}

export function useSettings() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.settings,
  };
}

export function useUpdateSettings() {
  return useStoreMutation(async (settings: Partial<AppSettings>) => {
    await updateAppData((d) => ({ ...d, settings: { ...d.settings, ...settings } }));
    return settings;
  });
}

export function useSaveCategory() {
  return useStoreMutation(async (category: Category) => {
    await updateAppData((data) => saveCategory(data, category));
  });
}

export function useDeleteCategory() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((data) => deleteCategory(data, id));
  });
}

export function useRevenue() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.revenue,
  };
}

export function useSetEndDate() {
  return useStoreMutation(async (endDate: string) => {
    let next!: RevenueConfig;
    await updateAppData((d) => {
      const revenue: RevenueConfig = {
        ...d.revenue,
        endDate,
        setupMode: d.revenue.setupMode ?? "balance",
      };
      next = revenue;
      const entry = latestRevenue(revenue);
      if (!entry) {
        return { ...d, revenue };
      }
      const dailyLimit = recalculateHardLimit(
        entry.amount,
        endDate,
        revenue,
        d.expenses
      );
      return {
        ...d,
        revenue,
        budget: {
          ...d.budget,
          dailyLimit,
          updatedAt: new Date().toISOString(),
        },
      };
    });
    return next;
  });
}

export function useSetDailyDefault() {
  return useStoreMutation(async (dailyLimit: number) => {
    await updateAppData((d) => ({
      ...d,
      budget: {
        ...d.budget,
        dailyLimit,
        updatedAt: new Date().toISOString(),
      },
      revenue: {
        ...d.revenue,
        setupMode: "daily_default",
      },
    }));
    return dailyLimit;
  });
}

export function useLoans() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.loans ?? [],
  };
}

export function useAddLoan() {
  return useStoreMutation(
    async (input: { amount: number; dueDate: string; note?: string }) => {
      const loan = createLoan(input);
      await updateAppData((d) => ({
        ...d,
        loans: [loan, ...(d.loans ?? [])],
      }));
      return loan;
    }
  );
}

export function useMarkLoanPaid() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((d) => ({
      ...d,
      loans: (d.loans ?? []).map((l) =>
        l.id === id ? { ...l, paidAt: new Date().toISOString() } : l
      ),
    }));
    return id;
  });
}

export function useDeleteLoan() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((d) => ({
      ...d,
      loans: (d.loans ?? []).filter((l) => l.id !== id),
    }));
    return id;
  });
}

export function useWishes() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.wishes ?? [],
  };
}

export function useArchives() {
  const q = useAppData();
  return {
    ...q,
    data: q.data?.archives ?? [],
  };
}

export function useAddWish() {
  return useStoreMutation(async (input: { name: string; amount: number; priority?: boolean }) => {
    const wish = createWish(input);
    await updateAppData((d) => ({
      ...d,
      wishes: [wish, ...(d.wishes ?? [])],
    }));
    return wish;
  });
}

export function useSetWishPriority() {
  return useStoreMutation(async ({ id, priority }: { id: string; priority: boolean }) => {
    await updateAppData((d) => ({
      ...d,
      wishes: (d.wishes ?? []).map((w) =>
        w.id === id && !w.boughtAt ? { ...w, priority } : w
      ),
    }));
    return id;
  });
}

export function useMarkWishBought() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((d) => ({
      ...d,
      wishes: (d.wishes ?? []).map((w) =>
        w.id === id ? { ...w, boughtAt: new Date().toISOString() } : w
      ),
    }));
    return id;
  });
}

export function useDeleteWish() {
  return useStoreMutation(async (id: string) => {
    await updateAppData((d) => ({
      ...d,
      wishes: (d.wishes ?? []).filter((w) => w.id !== id),
    }));
    return id;
  });
}

export function useAddRevenue() {
  return useStoreMutation(
    async (input: {
      amount: number;
      endDate: string;
      receivedOn?: string;
      saveThisMonth?: boolean;
      paySelfTax?: boolean;
      loan?: { amount: number; dueDate: string; note?: string };
    }) => {
      let result!: { revenue: RevenueConfig; dailyLimit: number };
      await updateAppData((d) => {
        const next = applyNewBalance(d, {
          amount: input.amount,
          endDate: input.endDate,
          receivedOn: input.receivedOn,
          saveThisMonth: Boolean(input.saveThisMonth),
          paySelfTax: Boolean(input.paySelfTax),
          loan: input.loan,
        });
        result = {
          revenue: next.revenue,
          dailyLimit: next.budget.dailyLimit,
        };
        return next;
      });
      return result;
    }
  );
}

export function useSetSaveThisMonth() {
  return useStoreMutation(async (saveThisMonth: boolean) => {
    await updateAppData((d) => {
      const savePercent = resolveSavePercent(d.revenue);
      const revenue: RevenueConfig = {
        ...d.revenue,
        saveThisMonth,
        savePercent,
      };
      const entry = latestRevenue(revenue);
      const expenses = entry
        ? upsertCycleSavings(
            d.expenses,
            revenue.entries,
            entry,
            saveThisMonth,
            savePercent,
          )
        : d.expenses;
      if (!entry || !revenue.endDate) {
        return { ...d, expenses, revenue };
      }
      const dailyLimit = recalculateHardLimit(
        entry.amount,
        revenue.endDate,
        revenue,
        expenses
      );
      return {
        ...d,
        expenses,
        revenue,
        budget: {
          ...d.budget,
          dailyLimit,
          updatedAt: new Date().toISOString(),
        },
      };
    });
    return saveThisMonth;
  });
}

export function useRestoreSpendWindow() {
  return useStoreMutation(async () => {
    await updateAppData((d) => restoreSpendWindow(d));
  });
}

export function useResetSpendWindow() {
  return useStoreMutation(async (input: { paydayKeep: number }) => {
    await updateAppData((d) =>
      resetSpendWindow(d, { paydayKeep: input.paydayKeep }),
    );
  });
}

export function useRefreshBalance() {
  return useStoreMutation(async () => {
    const sender = spendStore.get()?.settings?.smsSender;
    const result = await requestBalanceRefresh({ data: { sender } });
    if (!result.ok) {
      throw new Error(result.error);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 3500));
    await pullFromCloud();
    return result;
  });
}

export function useSetPaydayKeep() {
  return useStoreMutation(async (amount: number) => {
    const paydayKeep = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
    await updateAppData((d) => {
      const revenue: RevenueConfig = {
        ...d.revenue,
        paydayKeep: paydayKeep > 0 ? paydayKeep : undefined,
      };
      const entry = latestRevenue(revenue);
      if (!entry || !revenue.endDate) {
        return { ...d, revenue };
      }
      const dailyLimit = recalculateHardLimit(
        entry.amount,
        revenue.endDate,
        revenue,
        d.expenses,
      );
      return {
        ...d,
        revenue,
        budget: {
          ...d.budget,
          dailyLimit,
          updatedAt: new Date().toISOString(),
        },
      };
    });
    return paydayKeep;
  });
}

export function useSaveRevenueConfig() {
  return useStoreMutation(async (config: RevenueConfig) => {
    await updateAppData((d) => ({ ...d, revenue: config }));
    return config;
  });
}

export function useClearAllData() {
  return useStoreMutation(async () => {
    await clearAllData();
  });
}

export function useCloudSync() {
  const pull = useStoreMutation(async () => pullFromCloud());
  const push = useStoreMutation(async () => {
    await pushToCloud();
  });
  return { pull, push };
}

/** Kept so older call sites type-check if they imported this key. */
export const appDataKey = ["appData"] as const;

export function usePeekLocal(): AppData | null {
  return peekLocalAppData();
}
