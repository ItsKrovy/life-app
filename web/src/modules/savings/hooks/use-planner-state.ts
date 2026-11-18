"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  createDefaultSettings,
  type DepositLogEntry,
  type ForeseeScenario,
  type PlannerSettings,
} from "@/modules/savings/lib/defaults";
import {
  getPlannerSnapshot,
  getServerPlannerSnapshot,
  getServerStorageInfo,
  getStorageInfo,
  hydratePlannerFromCloud,
  setPlannerSettings,
  subscribePlanner,
  subscribeStorageInfo,
} from "@/modules/savings/lib/planner-store";
import {
  compareForesee,
  monthlyForGoal,
  projectSavings,
  type ProjectionInput,
  type ProjectionResult,
} from "@/modules/savings/lib/calc";
import { calculateMonthlyAccrual } from "@/modules/savings/lib/interest-accrual";
import { format } from "date-fns";
import { calendarDateInTimeZone } from "@/lib/timezone";

const subscribeHydrated = () => () => {};
const getHydratedClient = () => true;
const getHydratedServer = () => false;

export function usePlannerState() {
  const settings = useSyncExternalStore(
    subscribePlanner,
    getPlannerSnapshot,
    getServerPlannerSnapshot
  );

  // True after client mount so we can avoid flash of wrong data if needed
  const hydrated = useSyncExternalStore(
    subscribeHydrated,
    getHydratedClient,
    getHydratedServer
  );

  const storageInfo = useSyncExternalStore(
    subscribeStorageInfo,
    getStorageInfo,
    getServerStorageInfo
  );

  // Restore the cache; Pusher and foreground sync reconcile it with the cloud.
  useEffect(() => {
    if (!hydrated) return;
    void hydratePlannerFromCloud();
  }, [hydrated]);

  const [activeForeseeIds, setActiveForeseeIds] = useState<string[]>([]);

  const update = useCallback(<K extends keyof PlannerSettings>(key: K, value: PlannerSettings[K]) => {
    setPlannerSettings((s) => ({ ...s, [key]: value }));
  }, []);

  const patch = useCallback((partial: Partial<PlannerSettings>) => {
    setPlannerSettings((s) => ({ ...s, ...partial }));
  }, []);

  const resetToReal = useCallback(() => {
    setPlannerSettings((prev) => ({
      ...createDefaultSettings(),
      accountNumber: prev.accountNumber,
      goals: prev.goals,
    }));
    setActiveForeseeIds([]);
  }, []);

  const baseInput: ProjectionInput = useMemo(
    () => ({
      balance: settings.balance,
      birthday: settings.birthday,
      annualRate: settings.annualRate,
      monthlyRate: settings.monthlyRate,
      taxRate: settings.taxRate,
      targetRetirementAge: settings.targetRetirementAge,
      inflationRate: settings.inflationRate,
      monthlyContribution: settings.monthlyContribution,
      contributionStartDate: settings.contributionStartDate,
      contributionEndDate: settings.contributionEndDate,
      termMonths: settings.termMonths,
      termStartDate: settings.termStartDate,
      baseRate: settings.baseRate,
      assumeBonus: settings.assumeBonus,
    }),
    [settings]
  );

  const baseProjection: ProjectionResult = useMemo(
    () => projectSavings(baseInput),
    [baseInput]
  );

  const [today, setToday] = useState(() => calendarDateInTimeZone(settings.interestAccrualRules.timezone));
  useEffect(() => {
    const refresh = () => setToday(calendarDateInTimeZone(settings.interestAccrualRules.timezone));
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [settings.interestAccrualRules.timezone]);
  const interestAccrual = useMemo(() => {
    return calculateMonthlyAccrual(settings, today.slice(0, 7), today);
  }, [settings, today]);

  const activeScenarios = useMemo(
    () =>
      settings.foreseeScenarios.filter(
        (s) => activeForeseeIds.includes(s.id) || activeForeseeIds.length === 0
      ),
    [settings.foreseeScenarios, activeForeseeIds]
  );

  const foreseeInput: ProjectionInput = useMemo(() => {
    if (settings.foreseeScenarios.length === 0) return baseInput;

    const ids =
      activeForeseeIds.length > 0
        ? activeForeseeIds
        : settings.foreseeScenarios.map((s) => s.id);

    return {
      ...baseInput,
      oneTimeDeposits: settings.foreseeScenarios
        .filter((s) => s.type === "one-time" && ids.includes(s.id))
        .map((s) => ({
          date: s.startDate ?? new Date().toISOString().slice(0, 10),
          amount: s.amount,
        })),
      extraMonthly: settings.foreseeScenarios
        .filter((s) => s.type === "monthly" && ids.includes(s.id))
        .map((s) => ({ amount: s.amount, startDate: s.startDate })),
    };
  }, [baseInput, settings.foreseeScenarios, activeForeseeIds]);

  const foreseeProjection = useMemo(
    () => projectSavings(foreseeInput),
    [foreseeInput]
  );

  const hasForesee = settings.foreseeScenarios.length > 0;

  const addScenario = useCallback((scenario: Omit<ForeseeScenario, "id" | "createdAt">) => {
    const s: ForeseeScenario = {
      ...scenario,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    setPlannerSettings((prev) => ({
      ...prev,
      foreseeScenarios: [...prev.foreseeScenarios, s],
    }));
    setActiveForeseeIds((ids) => [...ids, s.id]);
    return s;
  }, []);

  const removeScenario = useCallback((id: string) => {
    setPlannerSettings((prev) => ({
      ...prev,
      foreseeScenarios: prev.foreseeScenarios.filter((s) => s.id !== id),
    }));
    setActiveForeseeIds((ids) => ids.filter((x) => x !== id));
  }, []);

  const applyScenarioToReal = useCallback((id: string) => {
    setPlannerSettings((prev) => {
      const scenario = prev.foreseeScenarios.find((s) => s.id === id);
      if (!scenario) return prev;
      if (scenario.type === "one-time") {
        const entry: DepositLogEntry = {
          id: crypto.randomUUID(),
          amount: scenario.amount,
          date: new Date().toISOString().slice(0, 10),
          note: `Applied foresee: ${scenario.name}`,
        };
        return {
          ...prev,
          balance: Math.round((prev.balance + scenario.amount) * 100) / 100,
          depositHistory: [entry, ...prev.depositHistory],
          foreseeScenarios: prev.foreseeScenarios.map((s) =>
            s.id === id ? { ...s, applied: true } : s
          ),
        };
      }
      return {
        ...prev,
        monthlyContribution:
          Math.round((prev.monthlyContribution + scenario.amount) * 100) / 100,
        contributionStartDate:
          prev.contributionStartDate ?? new Date().toISOString().slice(0, 10),
        foreseeScenarios: prev.foreseeScenarios.map((s) =>
          s.id === id ? { ...s, applied: true } : s
        ),
      };
    });
  }, []);

  const addDeposit = useCallback((amount: number, note?: string, date?: string) => {
    const entry: DepositLogEntry = {
      id: crypto.randomUUID(),
      amount,
      date: date ?? format(new Date(), "yyyy-MM-dd"),
      note,
    };
    setPlannerSettings((prev) => ({
      ...prev,
      balance: Math.round((prev.balance + amount) * 100) / 100,
      depositHistory: [entry, ...prev.depositHistory],
    }));
  }, []);

  const removeDeposit = useCallback((id: string) => {
    setPlannerSettings((prev) => {
      const row = prev.depositHistory.find((entry) => entry.id === id);
      if (!row) return prev;
      return {
        ...prev,
        balance: Math.round((prev.balance - row.amount) * 100) / 100,
        totalInterestEarned: row.reminderKind === "interest"
          ? Math.round((prev.totalInterestEarned - row.amount) * 100) / 100
          : prev.totalInterestEarned,
        depositHistory: prev.depositHistory.filter((entry) => entry.id !== id),
      };
    });
  }, []);

  const foreseeComparison = useMemo(
    () =>
      compareForesee(
        baseInput,
        settings.foreseeScenarios.map((s) => ({
          id: s.id,
          name: s.name,
          type: s.type,
          amount: s.amount,
          startDate: s.startDate,
        }))
      ),
    [baseInput, settings.foreseeScenarios]
  );

  const goalMonthly = useCallback(
    (goal: number) => monthlyForGoal(baseInput, goal),
    [baseInput]
  );

  const sensitivityProjection = useMemo(
    () =>
      projectSavings({
        ...baseInput,
        monthlyRate: (settings.monthlyRate ?? 0) + 0.05,
        annualRate: settings.annualRate + 0.5,
      }),
    [baseInput, settings.annualRate, settings.monthlyRate]
  );

  return {
    settings,
    hydrated,
    storageInfo,
    update,
    patch,
    resetToReal,
    baseInput,
    baseProjection,
    interestAccrual,
    foreseeProjection,
    hasForesee,
    activeForeseeIds,
    setActiveForeseeIds,
    addScenario,
    removeScenario,
    applyScenarioToReal,
    addDeposit,
    removeDeposit,
    foreseeComparison,
    goalMonthly,
    sensitivityProjection,
    activeScenarios,
  };
}

export type PlannerState = ReturnType<typeof usePlannerState>;
