"use client";

import { useEffect, useState } from "react";
import { Settings2, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { formatMNT } from "@/lib/format";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { CopyAccountNumber } from "@/modules/savings/components/account-number";
import { dailyInterest } from "@/modules/savings/lib/calc";
import { completedBankDate } from "@/modules/savings/lib/nightly-interest";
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
  const currentDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE);
  const currentMonth = currentDate.slice(0, 7);
  const baseline = settings.interestBaselines.find((row) => row.month === currentMonth);
  const currentDailyInterest = dailyInterest(settings.balance, settings.annualRate);
  const saveAccumulatedInterest = (amount: number) => {
    const next = {
      month: currentMonth,
      amount,
      kind: "gross" as const,
      accruedThrough: completedBankDate(currentDate),
      updatedAt: new Date().toISOString(),
    };
    const interestBaselines = [
      ...settings.interestBaselines.filter((row) => row.month !== currentMonth),
      next,
    ];
    patch({
      interestBaselines,
      accrualOpeningBalance: settings.accrualOpeningBalance ?? {
        amount: settings.balance,
        effectiveDate: currentDate,
      },
    });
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
        <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
          <Settings2 className="h-4 w-4 text-muted-foreground" />
          Control panel
        </CardTitle>
        <Button size="sm" variant="ghost" onClick={resetToReal} className="text-xs">
          <RotateCcw className="h-3.5 w-3.5" />
          Reset to real
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 text-xs text-muted-foreground leading-relaxed">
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
          <CommittedInput
            type="number"
            step="0.01"
            value={settings.balance}
            onChange={(e) => update("balance", Number(e.target.value) || 0)}
          />
        </Field>

        <div className="space-y-3 rounded-xl border border-border bg-background/40 p-3">
          <div>
            <p className="text-sm font-medium text-foreground">Bank interest</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Copy the accumulated interest currently shown by TDB. That is the only value you
              need to enter.
            </p>
          </div>
          <Field label="Accumulated interest (₮)">
            <CommittedInput
              type="number"
              min="0"
              step="0.01"
              placeholder="For example, 12402.01"
              value={baseline?.amount ?? ""}
              onChange={(e) => saveAccumulatedInterest(Number(e.target.value) || 0)}
            />
          </Field>
          <div className="rounded-lg border border-emerald-500/15 bg-emerald-500/5 px-3 py-2 text-xs text-muted-foreground">
            <span className="text-muted-foreground">Daily interest:</span>{" "}
            <span className="font-medium tabular-nums text-emerald-300">
              {formatMNT(currentDailyInterest)}
            </span>
            <span className="text-muted-foreground"> · counts completed bank days; the new month starts at zero</span>
          </div>
        </div>

        <Field label="Savings account number">
          <div className="flex items-center gap-2">
            <CommittedInput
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
          <p className="text-[11px] text-muted-foreground">
            Saved on Important and in Playground so you can copy it when
            transferring.
          </p>
        </Field>

        <Field label="Term">
          <select
            className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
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
            className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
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
          <CommittedInput
            type="number"
            step="0.1"
            value={settings.taxRate}
            onChange={(e) => update("taxRate", Number(e.target.value) || 0)}
          />
        </Field>

        <Field label="Birthday">
          <CommittedInput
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
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>50</span>
            <span>55</span>
            <span>60</span>
          </div>
        </div>

        <Field label="Extra monthly deposit (₮)">
          <CommittedInput
            type="number"
            step="any"
            value={settings.monthlyContribution}
            onChange={(e) => update("monthlyContribution", Number(e.target.value) || 0)}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Contribution start">
            <CommittedInput
              type="date"
              value={settings.contributionStartDate ?? ""}
              onChange={(e) =>
                update("contributionStartDate", e.target.value || null)
              }
            />
          </Field>
          <Field label="Contribution ends">
            <CommittedInput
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
          <CommittedInput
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

// Keep typing local; persist and recalculate only after editing finishes.
function CommittedInput({ value, onChange, onBlur, ...props }: React.ComponentProps<typeof Input>) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return <Input {...props} value={draft} onChange={(event) => setDraft(event.target.value)}
    onBlur={(event) => {
      if (String(value ?? "") !== event.target.value) onChange?.(event);
      onBlur?.(event);
    }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}
