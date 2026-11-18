import { useId, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatMNT } from "@/lib/format";
import { sameJson } from "@/lib/merge";
import { nowInTimeZone } from "@/lib/timezone";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { spendStore } from "@/modules/spend/lib/store";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import type { PlannerState } from "../hooks/use-planner-state";
import { savingsCycle, savingsPlanAccounts } from "../lib/cycle-plan";
import {
  latestSavingsPlan,
  MAX_SAVINGS_AMOUNT,
  savingsMoney,
  savingsPlanBudget,
  validatePlanRequest,
  validateSavingsAllocations,
  type SavingsPlan,
  type SavingsPlanRequest,
} from "../lib/goals";
import { getPlannerSnapshot, setPlannerSettings } from "../lib/planner-store";
import { requestSavingsRecommendation } from "../lib/recommendation.functions";

const money = (amount: number) =>
  formatMNT(amount, { decimals: Number.isInteger(amount) ? 0 : 2 });

export function MonthlySavingsPlan({ state }: { state: PlannerState }) {
  const { data: spend } = useAppData();
  const bills = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const timeZone = state.settings.interestAccrualRules.timezone;
  const cycle = savingsCycle(spend, bills, nowInTimeZone(timeZone));
  const { goals } = state.settings;
  const current = cycle ? latestSavingsPlan(goals, cycle.id) : undefined;
  const previous = goals.plans
    .filter((plan) => plan.cycleId !== cycle?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="space-y-4">
      {current && <SavedPlan plan={current} />}
      {cycle ? (
        <PlanEditor
          key={cycle.id}
          state={state}
          cycle={cycle}
          current={current}
          last={previous[0]}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Plan your next payday</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              {spend.settings.currency === "MNT"
                ? "Start an active spending cycle with your current balance to plan how much to save."
                : "Savings accounts and recommendations are currently in MNT."}
            </p>
            <Button asChild variant="outline">
              <Link
                to="/$module/$"
                params={{ module: "spend", _splat: "settings" }}
              >
                Open Spend settings
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
      {previous.length > 0 && (
        <details className="space-y-3 rounded-xl border p-4">
          <summary className="cursor-pointer font-medium">Past cycles</summary>
          {previous.map((plan) => (
            <SavedPlan key={plan.id} plan={plan} />
          ))}
        </details>
      )}
    </div>
  );
}

function PlanEditor({
  state,
  cycle,
  current,
  last,
}: {
  state: PlannerState;
  cycle: NonNullable<ReturnType<typeof savingsCycle>>;
  current?: SavingsPlan;
  last?: SavingsPlan;
}) {
  const [income, setIncome] = useState<string>();
  const [costs, setCosts] = useState(() => {
    const previousCosts = (current ?? last)?.livingCosts;
    return previousCosts === undefined ? "" : String(previousCosts);
  });
  const [extra, setExtra] = useState(() =>
    current?.extraCommitments ? String(current.extraCommitments) : "",
  );
  const [buffer, setBuffer] = useState<string>();
  const [includeRetirement, setIncludeRetirement] = useState<boolean>();
  const [showEditor, setShowEditor] = useState(!current);
  const [draft, setDraft] = useState<SavingsPlan>();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const retirement =
    includeRetirement ?? state.settings.goals.includeRetirement;
  const displayedIncome =
    income ?? String(current?.income ?? cycle.income ?? "");
  const displayedBuffer =
    buffer ??
    String(Math.max(cycle.paydayKeep, current?.buffer ?? last?.buffer ?? 0));

  function planInput() {
    const settings = getPlannerSnapshot();
    const live = savingsCycle(
      spendStore.get(),
      subscriptionsStore.get(),
      nowInTimeZone(settings.interestAccrualRules.timezone),
    );
    if (!live || live.id !== cycle.id)
      throw new Error(
        "The active cycle changed. Open the new cycle’s savings plan.",
      );
    if (!costs.trim())
      throw new Error(
        "Enter your remaining living costs. Use zero if they're already covered.",
      );
    if ([displayedBuffer, costs, extra].some((value) => Number(value) < 0))
      throw new Error("Enter non-negative budget amounts.");
    if (live.unknownBills && (!extra.trim() || Number(extra) <= 0))
      throw new Error("Include an estimate for bills without a known amount.");
    return validatePlanRequest({
      cycleId: live.id,
      startDate: live.startDate,
      endDate: live.endDate,
      income: Number(displayedIncome),
      availableCash: live.availableCash,
      commitments: savingsMoney(live.commitments + Number(extra)),
      livingCosts: Number(costs),
      buffer: Math.max(live.paydayKeep, Number(displayedBuffer)),
      accounts: savingsPlanAccounts(settings, retirement),
    });
  }

  async function makeDraft(useAI: boolean) {
    setError("");
    try {
      const input = planInput();
      setPending(true);
      const budget = savingsPlanBudget(input);
      const askAI =
        useAI &&
        budget > 0 &&
        input.accounts.some((account) => account.remaining !== 0);
      const manual = {
        summary:
          budget <= 0
            ? "Your expenses and buffer use the available cash for this cycle."
            : "Choose how much to put into each account.",
        allocations: input.accounts.map((account) => ({
          accountId: account.id,
          amount: Math.min(
            current?.allocations.find((row) => row.accountId === account.id)
              ?.amount ?? 0,
            account.remaining ?? budget,
            budget,
          ),
          reason: "Set manually.",
        })),
      };
      const result = askAI
        ? await requestSavingsRecommendation({ data: input })
        : { ok: true as const, recommendation: manual };
      if (!result.ok) throw new Error(result.error);
      const allocations = result.recommendation.allocations.map((row) => ({
        ...row,
        amount: budget > 0 ? row.amount : 0,
      }));
      setDraft({
        ...input,
        ...result.recommendation,
        allocations,
        source: askAI ? "ai" : "manual",
        id: input.cycleId,
        createdAt: new Date().toISOString(),
      });
      setAmounts(
        Object.fromEntries(
          allocations.map((row) => [row.accountId, String(row.amount)]),
        ),
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not prepare your plan.",
      );
    } finally {
      setPending(false);
    }
  }

  function save() {
    if (!draft) return;
    setError("");
    try {
      const live = planInput();
      if (!matchesDraft(draft, live))
        throw new Error(
          "Your budget or accounts changed. Refresh the draft before saving.",
        );
      const changed = draft.allocations.some(
        (row) => Number(amounts[row.accountId]) !== row.amount,
      );
      const edited = draft.allocations.map((row) => ({
        ...row,
        amount: Number(amounts[row.accountId]),
        reason:
          Number(amounts[row.accountId]) === row.amount
            ? row.reason
            : "Adjusted by you.",
      }));
      const content = validateSavingsAllocations(
        {
          summary: changed
            ? "You adjusted the transfer amounts for this cycle."
            : draft.summary,
          allocations: edited,
        },
        live,
      );
      const plan: SavingsPlan = {
        ...live,
        ...content,
        id: live.cycleId,
        createdAt: new Date().toISOString(),
        source: changed ? "manual" : draft.source,
        extraCommitments: savingsMoney(Number(extra)),
      };
      setPlannerSettings((previous) => ({
        ...previous,
        goals: {
          ...previous.goals,
          includeRetirement: retirement,
          plans: [
            ...previous.goals.plans.filter(
              (saved) => saved.cycleId !== plan.cycleId,
            ),
            plan,
          ],
        },
      }));
      setDraft(undefined);
      setShowEditor(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save your plan.",
      );
    }
  }

  const displayBudget = savingsPlanBudget({
    income: Number(displayedIncome),
    availableCash: cycle.availableCash,
    commitments: cycle.commitments + Number(extra),
    livingCosts: Number(costs),
    buffer: Math.max(cycle.paydayKeep, Number(displayedBuffer)),
  });
  if (!showEditor && current)
    return (
      <Button variant="outline" onClick={() => setShowEditor(true)}>
        Revise this cycle’s plan
      </Button>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {current ? "Revise your plan" : "Plan this cycle"}{" "}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {cycle.startDate} through {cycle.endDate}
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/50 p-3 text-sm sm:grid-cols-3">
          <div>
            <p className="text-muted-foreground">Remaining cycle cash</p>
            <p className="font-semibold">{money(cycle.availableCash)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Known bills and loans</p>
            <p className="font-semibold">{money(cycle.commitments)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Available to save</p>
            <p className="font-semibold">
              {costs.trim() && Number(displayedIncome) > 0
                ? money(displayBudget)
                : "—"}
            </p>
          </div>
        </div>
        <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
          <MoneyField
            label="Take-home income this cycle"
            value={displayedIncome}
            onChange={setIncome}
          />
          <MoneyField
            label="Remaining living costs"
            value={costs}
            onChange={setCosts}
            hint="Food, transport, and other spending until the cycle ends."
          />
          <MoneyField
            label="Extra commitments"
            value={extra}
            onChange={setExtra}
            hint={
              cycle.unknownBills
                ? `Include an estimate for ${cycle.unknownBills} unpriced bill${cycle.unknownBills === 1 ? "" : "s"}.`
                : "Include any bills or loan payments that aren't listed in Spend."
            }
          />
          <MoneyField
            label="Cash buffer to keep"
            value={displayedBuffer}
            onChange={setBuffer}
            hint={
              cycle.paydayKeep > 0
                ? `Includes your existing ${money(cycle.paydayKeep)} payday buffer.`
                : "Extra cash to leave in your spending account."
            }
          />
          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch
              id="plan-retirement"
              checked={retirement}
              onCheckedChange={setIncludeRetirement}
            />
            <Label htmlFor="plan-retirement">
              Include {state.settings.goals.retirementName}
            </Label>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void makeDraft(true)} disabled={pending}>
            <Sparkles className="size-4" />
            {pending ? "Preparing plan…" : "Get AI recommendation"}
          </Button>
          <Button
            variant="outline"
            onClick={() => void makeDraft(false)}
            disabled={pending}
          >
            Enter amounts manually
          </Button>
        </div>
        {draft && (
          <div className="space-y-3 border-t pt-4">
            <h3 className="font-semibold">
              {draft.source === "ai" ? "AI recommendation" : "Draft plan"}
            </h3>
            <p className="text-sm text-muted-foreground">{draft.summary}</p>
            <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
              {draft.allocations.map((row) => (
                <MoneyField
                  key={row.accountId}
                  label={
                    draft.accounts.find((a) => a.id === row.accountId)?.name ??
                    "Savings account"
                  }
                  value={amounts[row.accountId] ?? "0"}
                  onChange={(value) =>
                    setAmounts((previous) => ({
                      ...previous,
                      [row.accountId]: value,
                    }))
                  }
                  hint={row.reason}
                />
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                Planned{" "}
                <strong>
                  {money(
                    Object.values(amounts).reduce(
                      (sum, value) => sum + Number(value),
                      0,
                    ),
                  )}
                </strong>{" "}
                of {money(savingsPlanBudget(draft))}
              </p>
              <Button onClick={save} disabled={pending}>
                Save plan
              </Button>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function matchesDraft(draft: SavingsPlan, live: SavingsPlanRequest) {
  const fields = validatePlanRequest(draft);
  return sameJson(fields, live);
}

function MoneyField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id} className="break-words">
        {label} (MNT)
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min="0"
        max={MAX_SAVINGS_AMOUNT}
        step="0.01"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p
          id={`${id}-hint`}
          className="break-words text-xs text-muted-foreground"
        >
          {hint}
        </p>
      )}
    </div>
  );
}

function SavedPlan({ plan }: { plan: SavingsPlan }) {
  const total = savingsMoney(
    plan.allocations.reduce((sum, row) => sum + row.amount, 0),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{money(total)} planned</CardTitle>
        <p className="text-sm text-muted-foreground">
          {plan.startDate} through {plan.endDate} ·{" "}
          {plan.source === "ai" ? "AI recommendation" : "Manual plan"}
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="break-words text-muted-foreground">{plan.summary}</p>
        <ul className="divide-y">
          {plan.allocations.map((row) => (
            <li
              key={row.accountId}
              className="flex items-start justify-between gap-3 py-2"
            >
              <div className="min-w-0">
                <p className="break-words font-medium">
                  {plan.accounts.find((a) => a.id === row.accountId)?.name}
                </p>
                <p className="break-words text-muted-foreground">
                  {row.reason}
                </p>
              </div>
              <strong className="shrink-0 tabular-nums">
                {money(row.amount)}
              </strong>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Transfer at your bank, then record deposits in Savings to update your
          balances.
        </p>
      </CardContent>
    </Card>
  );
}
