import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { LoaderCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMNT } from "@/lib/format";
import { sameJson } from "@/lib/merge";
import { nowInTimeZone } from "@/lib/timezone";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { spendStore } from "@/modules/spend/lib/store";
import { estimateBills } from "@/modules/subscriptions/lib/fx.functions";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import type { PlannerState } from "../hooks/use-planner-state";
import { projectSavings, retirementProjectionInput } from "../lib/calc";
import { savingsCycle, savingsRecommendationInput } from "../lib/cycle-plan";
import {
  latestSavingsPlan,
  MAX_SAVINGS_AMOUNT,
  RETIREMENT_ACCOUNT_ID,
  savingsMoney,
  savingsPlanRetirementDeadline,
  savingsPlanRetirementImpact,
  validatePlanRequest,
  validateSavingsAllocations,
  type SavingsPlan,
  type SavingsPlanRequest,
} from "../lib/goals";
import { getPlannerSnapshot, setPlannerSettings } from "../lib/planner-store";
import { requestSavingsRecommendation } from "../lib/recommendation.functions";
import { CopyAccountNumber } from "./account-number";

const money = (amount: number) =>
  formatMNT(amount, { decimals: Number.isInteger(amount) ? 0 : 2 });

const FUTURE_SALARY_PLAN_KEY = "life:savings-future-salary-plan-v1";
const planActionClassName = "text-muted-foreground hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent";
type FutureSalaryPlan = SavingsPlanRequest & Pick<SavingsPlan, "summary" | "allocations" | "retirementImpact">;

function readFutureSalaryPlan(): FutureSalaryPlan | undefined {
  try {
    const saved = window.localStorage.getItem(FUTURE_SALARY_PLAN_KEY);
    if (saved === null) return;
    const raw: unknown = JSON.parse(saved);
    const plan = validatePlanRequest(raw);
    return { ...plan, ...validateSavingsAllocations(raw, plan), retirementImpact: savingsPlanRetirementImpact(raw) };
  } catch {
    return undefined;
  }
}

export function MonthlySavingsPlan({ state }: { state: PlannerState }) {
  const { data: spend } = useAppData();
  const bills = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const spendStorage = useSyncExternalStore(spendStore.subscribeStorage, spendStore.getStorage, spendStore.getServerStorage);
  const billStorage = useSyncExternalStore(subscriptionsStore.subscribeStorage, subscriptionsStore.getStorage, subscriptionsStore.getServerStorage);
  const loading = [spendStorage, billStorage].some(({ status }) => status === "boot" || status === "loading");
  const cycle = savingsCycle(spend, bills, nowInTimeZone(state.settings.interestAccrualRules.timezone));
  const { goals, accountNumber } = state.settings;
  const accountNumbers = new Map(goals.accounts.map((account) => [account.id, account.accountNumber]));
  accountNumbers.set(RETIREMENT_ACCOUNT_ID, accountNumber);
  const current = cycle ? latestSavingsPlan(goals, cycle.id) : undefined;
  const previous = goals.plans
    .filter((plan) => plan.cycleId !== cycle?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="space-y-4">
      {cycle ? (
        <CurrentPlan key={cycle.id} cycle={cycle} plan={current} loading={loading} accountNumbers={accountNumbers} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Plan your next payday</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              {spend.settings.currency === "MNT"
                ? "Start a spending cycle to get a recommendation for the cash you have now."
                : "Savings accounts and recommendations are in MNT."}
            </p>
            <Button asChild variant="outline">
              <Link to="/$module/$" params={{ module: "spend", _splat: "settings" }}>
                Open Spend settings
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
      {spend.settings.currency === "MNT" && (
        <FutureSalary loading={loading} accountNumbers={accountNumbers} />
      )}
      {previous.length > 0 && (
        <details className="space-y-3 rounded-xl border p-4">
          <summary className="cursor-pointer font-medium">Past cycles</summary>
          {previous.map((plan) => (
            <CyclePlanCard key={plan.id} period={plan} plan={plan} accountNumbers={accountNumbers} />
          ))}
        </details>
      )}
    </div>
  );
}

async function prepareRecommendation(futureSalary?: number, cycleId?: string) {
  const originalBills = subscriptionsStore.get();
  const estimatedBills = originalBills.bills.some((bill) => !bill.paused && bill.currency && bill.currency !== "MNT")
    ? await estimateBills({ data: originalBills }).catch(() => originalBills)
    : originalBills;

  function readBasis() {
    const settings = getPlannerSnapshot();
    const bills = subscriptionsStore.get();
    const input = savingsRecommendationInput(
      settings,
      spendStore.get(),
      sameJson(bills, originalBills) ? estimatedBills : bills,
      nowInTimeZone(settings.interestAccrualRules.timezone),
      futureSalary,
    );
    const savedPlan = futureSalary === undefined
      ? latestSavingsPlan(settings.goals, input.plan.cycleId)
      : undefined;
    return { input, savedPlan, projectionInput: retirementProjectionInput(settings, input.finances.today) };
  }

  const basis = readBasis();
  if (cycleId && basis.input.plan.cycleId !== cycleId)
    throw new Error("The active cycle changed. Try again.");
  const result = await requestSavingsRecommendation({ data: basis.input });
  if (!result.ok) throw new Error(result.error);
  if (!sameJson(basis, readBasis()))
    throw new Error("Your finances changed. Get a fresh recommendation.");

  const { retirementProjection } = basis.input;
  const amount = result.recommendation.allocations.find(({ accountId }) => accountId === RETIREMENT_ACCOUNT_ID)?.amount ?? 0;
  const retirementImpact = retirementProjection && amount > 0 ? {
    balanceWithoutTransfer: retirementProjection.balanceWithoutTransfer,
    balanceWithTransfer: projectSavings({
      ...basis.projectionInput,
      oneTimeDeposits: [{ date: retirementProjection.transferDate, amount }],
    }).finalBalance,
  } : undefined;
  return { recommendation: { ...result.recommendation, retirementImpact }, basis, readBasis };
}

function useRecommendation() {
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof prepareRecommendation>>>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function generate(futureSalary?: number, cycleId?: string) {
    setError("");
    setDraft(undefined);
    setPending(true);
    try {
      setDraft(await prepareRecommendation(futureSalary, cycleId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare your plan.");
    } finally {
      setPending(false);
    }
  }

  return { draft, pending, error, generate, setDraft, setError };
}

function CurrentPlan({
  cycle,
  plan,
  loading,
  accountNumbers,
}: {
  cycle: NonNullable<ReturnType<typeof savingsCycle>>;
  plan?: SavingsPlan;
  loading: boolean;
  accountNumbers: ReadonlyMap<string, string>;
}) {
  const { draft, pending, error, generate, setDraft, setError } = useRecommendation();

  function save() {
    if (!draft) return;
    setError("");
    try {
      if (!sameJson(draft.basis, draft.readBasis()))
        throw new Error("Your finances changed. Get a fresh recommendation before saving.");
      const result = draft.recommendation;
      const content = validateSavingsAllocations(result, result);
      const plan: SavingsPlan = {
        ...result,
        ...content,
        id: result.cycleId,
        createdAt: new Date().toISOString(),
        source: "ai",
      };
      setPlannerSettings((previous) => ({
        ...previous,
        goals: {
          ...previous.goals,
          plans: [
            ...previous.goals.plans.filter((saved) => saved.cycleId !== plan.cycleId),
            plan,
          ],
        },
      }));
      setDraft(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your plan.");
    }
  }

  return (
    <CyclePlanCard
      period={plan ?? cycle}
      plan={plan}
      accountNumbers={accountNumbers}
      action={
        <Button
          variant="ghost"
          size="icon"
          className={planActionClassName}
          aria-label={pending ? "Preparing plan…" : "Get AI recommendation"}
          title={pending ? "Preparing plan…" : "Get AI recommendation"}
          onClick={() => void generate(undefined, cycle.id)}
          disabled={loading || pending}
        >
          {pending ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Sparkles aria-hidden="true" />}
        </Button>
      }
    >
      {(error || draft) && (
        <CardContent className="space-y-4">
          {error && <PlanError error={error} />}
          {draft && (
            <div className="space-y-3 border-y py-4" aria-live="polite">
              <Recommendation plan={draft.recommendation} accountNumbers={accountNumbers} />
              <Button onClick={save}>Save plan</Button>
            </div>
          )}
        </CardContent>
      )}
    </CyclePlanCard>
  );
}

function FutureSalary({ loading, accountNumbers }: { loading: boolean; accountNumbers: ReadonlyMap<string, string> }) {
  const [open, setOpen] = useState(false);
  const [savedPlan, setSavedPlan] = useState<FutureSalaryPlan>();
  const [salaryDraft, setSalary] = useState<string>();
  const salary = salaryDraft ?? String(savedPlan?.income ?? "");
  const { draft, pending, error, generate, setDraft, setError } = useRecommendation();

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === FUTURE_SALARY_PLAN_KEY || event.key === null) {
        setSavedPlan(readFutureSalaryPlan());
      }
    }
    window.addEventListener("storage", onStorage);
    setSavedPlan(readFutureSalaryPlan());
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function save() {
    if (!draft) return;
    const plan = draft.recommendation;
    try {
      if (!sameJson(draft.basis, draft.readBasis()))
        throw new Error("Your finances changed. Get a fresh recommendation before saving.");
      window.localStorage.setItem(FUTURE_SALARY_PLAN_KEY, JSON.stringify(plan));
    } catch (cause) {
      setError(cause instanceof DOMException || !(cause instanceof Error)
        ? "Could not save the plan. Browser storage is unavailable or full."
        : cause.message);
      return;
    }
    setSavedPlan(plan);
    setSalary(undefined);
    setDraft(undefined);
    setError("");
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Card role="region" aria-labelledby="future-salary-plan-title">
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle id="future-salary-plan-title">Future salary plan</CardTitle>
            <DialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={planActionClassName}
                aria-label="Plan with a future salary"
                title="Plan with a future salary"
              >
                <Sparkles aria-hidden="true" />
              </Button>
            </DialogTrigger>
          </div>
          {savedPlan && (
            <>
              <p className="text-sm text-muted-foreground">
                {savedPlan.startDate} through {savedPlan.endDate} · Saved in this browser
              </p>
              <p className="text-sm">Expected take-home salary {money(savedPlan.availableCash)}</p>
            </>
          )}
        </CardHeader>
        {savedPlan && (
          <CardContent className="space-y-3">
            <Recommendation plan={savedPlan} accountNumbers={accountNumbers} />
          </CardContent>
        )}
      </Card>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Plan with a future salary</DialogTitle>
          <DialogDescription>Preview how to split your next paycheck.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            setSalary(salary);
            void generate(Number(salary));
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="future-take-home">Expected take-home salary (MNT)</Label>
            <Input
              id="future-take-home"
              type="number"
              inputMode="decimal"
              min="0.01"
              max={MAX_SAVINGS_AMOUNT}
              step="0.01"
              placeholder="3800000"
              required
              value={salary}
              disabled={pending}
              onChange={(event) => {
                setSalary(event.target.value);
                setDraft(undefined);
                setError("");
              }}
            />
          </div>
          <Button type="submit" disabled={loading || pending}>
            <Sparkles className="size-4" />
            {pending ? "Preparing plan…" : "Get future AI recommendation"}
          </Button>
        </form>
        {draft && (
          <div className="space-y-3 border-t pt-4" aria-live="polite">
            <p className="text-muted-foreground">
              {draft.recommendation.startDate} through {draft.recommendation.endDate}
            </p>
            <Recommendation plan={draft.recommendation} accountNumbers={accountNumbers} />
            <Button onClick={save}>Save in this browser</Button>
          </div>
        )}
        {error && <PlanError error={error} />}
      </DialogContent>
    </Dialog>
  );
}

function PlanError({ error }: { error: string }) {
  return <p role="alert" className="text-sm text-destructive">{error}</p>;
}

type RecommendedTransfers = Pick<SavingsPlan, "accounts" | "allocations" | "summary" | "asOfDate" | "retirementImpact">;

function transferTotal(plan: RecommendedTransfers) {
  return savingsMoney(plan.allocations.reduce((sum, row) => sum + row.amount, 0));
}

function Recommendation({ plan, accountNumbers }: {
  plan: RecommendedTransfers & Pick<SavingsPlan, "availableCash">;
  accountNumbers: ReadonlyMap<string, string>;
}) {
  const total = transferTotal(plan);
  return (
    <>
      <h3 className="font-semibold">{money(total)} in suggested transfers</h3>
      <p className="text-sm text-muted-foreground">
        {money(plan.availableCash - total)} left from your available cash
      </p>
      <TransferList plan={plan} accountNumbers={accountNumbers} />
    </>
  );
}

function TransferList({ plan, accountNumbers }: {
  plan: RecommendedTransfers;
  accountNumbers: ReadonlyMap<string, string>;
}) {
  const retirementDeadline = savingsPlanRetirementDeadline(plan);
  const retirementImpact = savingsPlanRetirementImpact(plan);
  return (
    <>
      <p className="break-words text-sm text-muted-foreground">{plan.summary}</p>
      <ul className="divide-y text-sm">
        {plan.allocations.map((row) => {
          const accountNumber = accountNumbers.get(row.accountId);
          return (
            <li key={row.accountId} className="py-2">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="min-w-0 break-words font-medium">
                    {plan.accounts.find((account) => account.id === row.accountId)?.name}
                  </p>
                  {accountNumber && (
                    <CopyAccountNumber
                      accountNumber={accountNumber}
                      compact
                      className="max-w-full gap-2 [&_p]:break-all [&_p]:whitespace-normal"
                    />
                  )}
                </div>
                <strong className="shrink-0 tabular-nums">{money(row.amount)}</strong>
              </div>
              {row.accountId === RETIREMENT_ACCOUNT_ID && retirementDeadline && (
                <p className="text-muted-foreground">
                  Deadline at age {retirementDeadline.age} ·{" "}
                  <time dateTime={retirementDeadline.targetDate}>{retirementDeadline.targetDate}</time>
                  {retirementDeadline.timeRemaining && ` · ${retirementDeadline.timeRemaining}`}
                </p>
              )}
              <p className="break-words text-muted-foreground">{row.reason}</p>
              {row.accountId === RETIREMENT_ACCOUNT_ID && retirementDeadline && retirementImpact && (
                <p className="mt-1 text-muted-foreground">
                  Projected at age {retirementDeadline.age} with this transfer{" "}
                  <strong className="text-foreground">{money(retirementImpact.balanceWithTransfer)}</strong>
                  {" "}({money(savingsMoney(retirementImpact.balanceWithTransfer - retirementImpact.balanceWithoutTransfer))} more).
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function CyclePlanCard({ period, plan, accountNumbers, action, children }: {
  period: Pick<SavingsPlan, "startDate" | "endDate">;
  plan?: SavingsPlan;
  accountNumbers: ReadonlyMap<string, string>;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>{plan ? `${money(transferTotal(plan))} planned` : "Plan this cycle"}</CardTitle>
          {action}
        </div>
        <p className="text-sm text-muted-foreground">
          {period.startDate} through {period.endDate}
          {plan && (plan.source === "ai" ? " · AI recommendation" : " · Manual plan")}
        </p>
      </CardHeader>
      {children}
      {plan && (
        <CardContent className="space-y-3 text-sm">
          <TransferList plan={plan} accountNumbers={accountNumbers} />
          <p className="text-muted-foreground">
            Transfer at your bank, then record deposits in Savings to update your balances.
          </p>
        </CardContent>
      )}
    </Card>
  );
}
