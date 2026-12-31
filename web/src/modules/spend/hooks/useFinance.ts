import { format, startOfDay } from "date-fns";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type {
  AppData,
  AppSettings,
  Budget,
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
import { addExpense, withExpenseSource } from "../lib/apply-expense";
import { requestBalanceRefresh } from "../lib/refresh-balance.functions";
import { createWish } from "../lib/wishes";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { refreshDocuments } from "@/lib/sync-registry";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { isBillLinkableExpense, linkExpenseToBill } from "../lib/link-expense-bill";
import { submitExpenseBillPayment } from "@/modules/subscriptions/lib/expense-payment.functions";
import { recordExpenseRefund, setExpenseRefunded } from "../lib/refund-expense";
import { requireUnlinkedPurchase } from "../lib/bank-refund";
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

type ExpenseDraft = Pick<Expense, "amount" | "category" | "note" | "date" | "differentSource">;

export function useAddExpense() {
  return useStoreMutation(
    async (input: ExpenseDraft) => {
      let result!: { expense: Expense };
      await updateAppData((d) => {
        if (!isTrackingEnabled(d.settings)) {
          throw new Error("Бүртгэл унтраалттай тул зарлага хадгалагдахгүй");
        }
        const added = addExpense(d, {
          amount: input.amount,
          category: input.category,
          note: input.note,
          date: input.date,
          differentSource: input.differentSource,
          id: uid(),
        });
        result = {
          expense: added.expense,
        };
        return added.data;
      });
      return result;
    }
  );
}

export function useLinkExpenseToBill() {
  const pending = useRef<{ key: string; operationId: string } | null>(null);
  return useStoreMutation(async (input: ExpenseDraft & {
    id: string;
    billId: string; dueDate: string;
  }) => {
    let bills = subscriptionsStore.get();
    const bill = bills.bills.find((b) => b.id === input.billId);
    if (!bill || bill.paused || bill.nextDue !== input.dueDate) {
      throw new Error("Төлбөрийн хуваарь өөрчлөгдсөн байна. Төлбөрөө дахин сонгоно уу.");
    }
    let hourlyExpense;
    if (bill.frequency === "hourly") {
      const spend = spendStore.get();
      const expense = spend.expenses.find(row => row.id === input.id);
      const bank = expense?.smsKey ? spend.bankTransactions?.find(row => row.id === expense.smsKey) : undefined;
      if (spend.settings.currency !== "MNT" || !expense || !isBillLinkableExpense(expense) || bank?.direction === "income")
        throw new Error("Энэ зарлагыг холбох боломжгүй байна.");
      if (input.amount !== expense.amount || input.date !== expense.date || input.note !== expense.note)
        throw new Error("Зарлагын өөрчлөлтөө эхлээд хадгалаад дараа нь төлбөртэй холбоно уу.");
      const details = { billId: bill.id, dueDate: bill.nextDue, expenseId: expense.id, amount: expense.amount,
        date: expense.date, differentSource: input.differentSource };
      const key = JSON.stringify(details);
      const operationId = pending.current?.key === key ? pending.current.operationId : uid();
      pending.current = { key, operationId };
      const result = await submitExpenseBillPayment({ data: { ...details, operationId } }).catch(() => null);
      if (result?.status !== "legacy") {
        await refreshDocuments([spendStore.blobPath, subscriptionsStore.blobPath]);
        if (result?.status === "rejected") {
          pending.current = null;
          throw new Error("Төлбөр эсвэл зарлага өөрчлөгдсөн байна. Дахин сонгоно уу.");
        }
        const recorded = subscriptionsStore.get().payments.some(payment => payment.id === operationId &&
          payment.billId === bill.id && payment.hourlyExpense?.id === input.id);
        if (!recorded && (result?.status !== "saved" || result.operationId !== operationId))
          throw new Error("Төлөлтийг баталгаажуулж чадсангүй. Дахин оролдоно уу.");
        pending.current = null;
        return input.id;
      }
      bills = subscriptionsStore.get();
      if (bills.bills.find(row => row.id === bill.id) !== bill || spendStore.get() !== spend)
        throw new Error("Мэдээлэл өөрчлөгдсөн байна. Дахин оролдоно уу.");
      hourlyExpense = { id: expense.id, occurredAt: bank?.occurredAt ?? expense.createdAt };
    }
    const nextBills = recordPayment(bills, bill.id, input.amount, input.date, input.dueDate, bill.conversion, undefined, hourlyExpense);
    if (nextBills === bills) throw new Error("Энэ төлбөрийг аль хэдийн төлсөн.");
    await updateAppData((data) => linkExpenseToBill(data, input, bill));
    subscriptionsStore.set(nextBills);
    return input.id;
  });
}

export function useUpdateExpense() {
  return useStoreMutation(
    async (input: Partial<ExpenseDraft> & { id: string }) => {
      await updateAppData((d) => {
        const existing = d.expenses.find((e) => e.id === input.id);
        if (!existing) throw new Error("Зарлага олдсонгүй. Гүйлгээгээ шинэчилнэ үү.");
        requireUnlinkedPurchase(d, existing);
        if (existing.financeAllocation) throw new Error("Энэ гүйлгээ зээл эсвэл хадгаламжтай холбогдсон байна.");
        const patched: Expense = {
          ...withExpenseSource(existing, input.differentSource),
          ...(!existing.billOccurrenceId && {
            amount: input.amount ?? existing.amount,
            category: input.category ?? existing.category,
            date: input.date ?? existing.date,
          }),
          note: input.note?.trim() ?? existing.note,
        };
        return {
          ...d,
          expenses: d.expenses.map((e) =>
            e.id === input.id ? patched : e
          ),
        };
      });
      return input.id;
    }
  );
}

export function useSetExpenseRefunded() {
  return useStoreMutation(async ({ id, refunded, amount }: { id: string; refunded: boolean; amount?: number }) => {
    await updateAppData((data) => refunded
      ? recordExpenseRefund(data, id, amount ?? NaN)
      : setExpenseRefunded(data, id, false));
    return id;
  });
}

export function useSetIncomeRecovered() {
  return useStoreMutation(async ({ transactionId, recovered }: { transactionId: string; recovered: boolean }) => {
    await updateAppData((data) => setIncomeRecovered(data, transactionId, recovered));
  });
}

export function useDeleteExpense() {
  return useStoreMutation(
    async (input: { id: string }) => {
      const { id } = input;
      await updateAppData((d) => {
        const removed = d.expenses.find((e) => e.id === id);
        requireUnlinkedPurchase(d, removed);
        if (removed?.financeAllocation) throw new Error("Энэ гүйлгээ зээл эсвэл хадгаламжтай холбогдсон байна.");
        const expenses = d.expenses.filter((e) => e.id !== id);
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
          return { ...d, expenses };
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
        const dailyLimit = recalculateHardLimit(
          latest.amount,
          d.revenue.endDate,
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
      income?: number;
      endDate: string;
      receivedOn?: string;
      saveThisMonth?: boolean;
      loan?: { amount: number; dueDate: string; note?: string };
    }) => {
      let result!: { revenue: RevenueConfig; dailyLimit: number };
      await updateAppData((d) => {
        const next = applyNewBalance(d, {
          amount: input.amount,
          income: input.income,
          endDate: input.endDate,
          receivedOn: input.receivedOn,
          saveThisMonth: Boolean(input.saveThisMonth),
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
