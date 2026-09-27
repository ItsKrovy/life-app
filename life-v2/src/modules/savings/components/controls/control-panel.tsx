"use client";

import { Settings2, RotateCcw } from "lucide-react";
import { addDays, format, parseISO } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { CopyAccountNumber } from "@/modules/savings/components/account-number";
import {
  TDBM_COMPOUND,
  isTdbmChannel,
  isTdbmTerm,
  tdbmRates,
  type TdbmChannel,
  type TdbmTerm,
} from "@/modules/savings/lib/defaults";
import type { PlannerState } from "@/modules/savings/hooks/use-planner-state";

type Props = {
  state: PlannerState;
};

export function ControlPanel({ state }: Props) {
  const { settings, update, patch, resetToReal } = state;
  const term: TdbmTerm = isTdbmTerm(settings.termMonths)
    ? settings.termMonths
    : TDBM_COMPOUND.termMonths;
  const channel: TdbmChannel = isTdbmChannel(settings.openingChannel)
    ? settings.openingChannel
    : TDBM_COMPOUND.openingChannel;
  const rates = tdbmRates(term, channel);
  const currentDate = new Date().toLocaleDateString("sv-SE", {
    timeZone: settings.interestAccrualRules.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const currentMonth = currentDate.slice(0, 7);
  const baseline = settings.interestBaselines.find((row) => row.month === currentMonth);
  const updateBaseline = (partial: Partial<NonNullable<typeof baseline>>) => {
    const next = {
      month: currentMonth,
      amount: baseline?.amount ?? 0,
      kind: baseline?.kind ?? ("gross" as const),
      accruedThrough: baseline?.accruedThrough ?? currentDate,
      updatedAt: new Date().toISOString(),
      ...baseline,
      ...partial,
    };
    const interestBaselines = [
      ...settings.interestBaselines.filter((row) => row.month !== currentMonth),
      next,
    ];

    // A bank total entered for today is enough to start tracking forward. The
    // current balance becomes tomorrow's opening principal; no past balance is
    // inferred and today's interest remains entirely inside the bank baseline.
    if (
      partial.amount !== undefined &&
      !settings.accrualOpeningBalance &&
      next.accruedThrough === currentDate
    ) {
      patch({
        interestBaselines,
        accrualOpeningBalance: {
          amount: settings.balance,
          effectiveDate: format(addDays(parseISO(currentDate), 1), "yyyy-MM-dd"),
        },
      });
      return;
    }

    update("interestBaselines", interestBaselines);
  };

  const applyProduct = (nextTerm: TdbmTerm, nextChannel: TdbmChannel) => {
    const next = tdbmRates(nextTerm, nextChannel);
    patch({
      termMonths: nextTerm,
      openingChannel: nextChannel,
      monthlyRate: next.monthlyRate,
      annualRate: next.annualRate,
      effectiveAnnualRate: next.effectiveAnnualRate,
      baseRate: next.annualRate,
    });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-zinc-100 text-base font-semibold">
          <Settings2 className="h-4 w-4 text-zinc-400" />
          Control panel
        </CardTitle>
        <Button size="sm" variant="ghost" onClick={resetToReal} className="text-xs">
          <RotateCcw className="h-3.5 w-3.5" />
          Reset to real
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 text-xs text-zinc-400 leading-relaxed">
          <p className="font-medium text-emerald-300/90">
            {TDBM_COMPOUND.bank} · {TDBM_COMPOUND.productName}
          </p>
          <p className="mt-1">
            {term}-month term · {channel === "online" ? "TDB Online" : "branch"}{" "}
            · {rates.monthlyRate}% / mo credited each month ({rates.annualRate}%
            nominal · {rates.effectiveAnnualRate}% effective). Terms roll until
            retirement.
          </p>
        </div>

        <Field label="Current balance (₮)">
          <Input
            type="number"
            step="0.01"
            value={settings.balance}
            onChange={(e) => update("balance", Number(e.target.value) || 0)}
          />
        </Field>

        <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
          <div>
            <p className="text-sm font-medium text-zinc-100">Current accumulated interest</p>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              Enter the total currently shown by your bank. The app treats it as the starting
              total. The nightly job then saves one more day of interest after the date it
              covers. For today’s total, your current balance automatically becomes tomorrow’s
              starting balance.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Accumulated interest shown by bank (₮)">
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="Enter the current total"
                value={baseline?.amount ?? ""}
                onChange={(e) => updateBaseline({ amount: Number(e.target.value) || 0 })}
              />
            </Field>
            <Field label="This total includes interest through">
              <Input
                type="date"
                min={`${currentMonth}-01`}
                max={`${currentMonth}-31`}
                value={baseline?.accruedThrough ?? ""}
                onChange={(e) => updateBaseline({ accruedThrough: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-end gap-2 text-xs text-zinc-400">
            <Field label="The bank amount is">
              <select
                className="h-9 rounded-md border border-zinc-800 bg-zinc-950 px-3"
                value={baseline?.kind ?? "gross"}
                onChange={(e) => updateBaseline({ kind: e.target.value === "net" ? "net" : "gross" })}
              >
                <option value="gross">Before tax (gross)</option>
                <option value="net">After tax (net)</option>
              </select>
            </Field>
            {baseline ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => update("interestBaselines", settings.interestBaselines.filter((row) => row.month !== currentMonth))}
              >
                Clear baseline
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] leading-relaxed text-zinc-500">
            The selected date is included in the bank total. The first nightly addition is for
            the following day, so the covered date is not counted twice. After-tax amounts are
            not taxed again.
          </p>
          <details className="rounded-lg border border-zinc-800/80 bg-zinc-950/40 p-3">
            <summary className="cursor-pointer text-xs font-medium text-zinc-300">
              Advanced daily calculation settings
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-[11px] leading-relaxed text-zinc-500">
                These settings reconstruct changing daily interest. The opening amount is
                principal before transactions on its effective date; only dated, recorded
                transactions change later daily balances.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Confirmed opening balance">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="1632000"
                    value={settings.accrualOpeningBalance?.amount ?? ""}
                    onChange={(e) =>
                      update("accrualOpeningBalance", e.target.value === "" ? undefined : {
                        amount: Number(e.target.value),
                        effectiveDate: settings.accrualOpeningBalance?.effectiveDate ?? `${currentMonth}-01`,
                      })
                    }
                  />
                </Field>
                <Field label="Opening effective date">
                  <Input
                    type="date"
                    value={settings.accrualOpeningBalance?.effectiveDate ?? ""}
                    onChange={(e) =>
                      update("accrualOpeningBalance", e.target.value === "" ? undefined : {
                        amount: settings.accrualOpeningBalance?.amount ?? settings.balance,
                        effectiveDate: e.target.value,
                      })
                    }
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Day-count basis">
                  <select
                    className="flex h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm"
                    value={settings.interestAccrualRules.dayCountBasis}
                    onChange={(e) => update("interestAccrualRules", {
                      ...settings.interestAccrualRules,
                      dayCountBasis: e.target.value === "366" ? 366 : 365,
                    })}
                  >
                    <option value="365">365 days</option>
                    <option value="366">366 days</option>
                  </select>
                </Field>
                <Field label="Bank timezone">
                  <Input
                    value={settings.interestAccrualRules.timezone}
                    onChange={(e) => update("interestAccrualRules", { ...settings.interestAccrualRules, timezone: e.target.value })}
                  />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input type="checkbox" checked={settings.interestAccrualRules.includeToday} onChange={(e) => update("interestAccrualRules", { ...settings.interestAccrualRules, includeToday: e.target.checked })} />
                Include today in accrued interest
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input type="checkbox" checked={settings.interestAccrualRules.transactionEligibleSameDay} onChange={(e) => update("interestAccrualRules", { ...settings.interestAccrualRules, transactionEligibleSameDay: e.target.checked })} />
                Deposits and withdrawals change eligible balance on their value date
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input type="checkbox" checked={settings.interestAccrualRules.roundDaily} onChange={(e) => update("interestAccrualRules", { ...settings.interestAccrualRules, roundDaily: e.target.checked })} />
                Round each day to two decimals before summing
              </label>
            </div>
          </details>
        </div>

        <Field label="Savings account number">
          <div className="flex items-center gap-2">
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste from TDB Online"
              className="font-mono tracking-wide"
              value={settings.accountNumber}
              onChange={(e) => update("accountNumber", e.target.value)}
              onBlur={(e) => update("accountNumber", e.target.value.trim())}
            />
            {settings.accountNumber.trim() ? (
              <CopyAccountNumber
                accountNumber={settings.accountNumber}
                compact
                hideValue
              />
            ) : null}
          </div>
          <p className="text-[11px] text-zinc-500">
            Saved on Important and in Playground so you can copy it when
            transferring.
          </p>
        </Field>

        <Field label="Term">
          <select
            className="flex h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100"
            value={term}
            onChange={(e) =>
              applyProduct(Number(e.target.value) === 12 ? 12 : 24, channel)
            }
          >
            <option value={12}>12 months · {tdbmRates(12, channel).monthlyRate}% / mo</option>
            <option value={24}>24 months · {tdbmRates(24, channel).monthlyRate}% / mo</option>
          </select>
        </Field>

        <Field label="Opening channel">
          <select
            className="flex h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100"
            value={channel}
            onChange={(e) =>
              applyProduct(term, e.target.value === "branch" ? "branch" : "online")
            }
          >
            <option value="online">
              TDB Online · {tdbmRates(term, "online").monthlyRate}% / mo
            </option>
            <option value="branch">
              Branch · {tdbmRates(term, "branch").monthlyRate}% / mo
            </option>
          </select>
        </Field>

        <Field label="Tax rate %">
          <Input
            type="number"
            step="0.1"
            value={settings.taxRate}
            onChange={(e) => update("taxRate", Number(e.target.value) || 0)}
          />
        </Field>

        <Field label="Birthday">
          <Input
            type="date"
            value={settings.birthday}
            onChange={(e) => update("birthday", e.target.value)}
          />
        </Field>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label>Target retirement age</Label>
            <span className="text-sm font-semibold text-emerald-400 tabular-nums">
              {settings.targetRetirementAge}
            </span>
          </div>
          <Slider
            min={50}
            max={60}
            step={1}
            value={[settings.targetRetirementAge]}
            onValueChange={([v]) => update("targetRetirementAge", v)}
          />
          <div className="flex justify-between text-[10px] text-zinc-600">
            <span>50</span>
            <span>55</span>
            <span>60</span>
          </div>
        </div>

        <Field label="Extra monthly deposit (₮)">
          <Input
            type="number"
            step="1000"
            value={settings.monthlyContribution}
            onChange={(e) => update("monthlyContribution", Number(e.target.value) || 0)}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Contribution start">
            <Input
              type="date"
              value={settings.contributionStartDate ?? ""}
              onChange={(e) =>
                update("contributionStartDate", e.target.value || null)
              }
            />
          </Field>
          <Field label="Contribution ends">
            <Input
              type="date"
              value={settings.contributionEndDate ?? ""}
              min={settings.contributionStartDate ?? undefined}
              onChange={(e) =>
                update("contributionEndDate", e.target.value || null)
              }
            />
          </Field>
        </div>

        <Field label="Inflation rate %">
          <Input
            type="number"
            step="0.1"
            value={settings.inflationRate}
            onChange={(e) => update("inflationRate", Number(e.target.value) || 0)}
          />
        </Field>
      </CardContent>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
