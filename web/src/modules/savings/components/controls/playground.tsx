"use client";

import { useMemo, useState } from "react";
import { Calculator, Zap, History, RotateCcw, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMNT } from "@/lib/format";
import { CopyAccountNumber } from "@/modules/savings/components/account-number";
import { REAL_ACCOUNT } from "@/modules/savings/lib/defaults";
import type { PlannerState } from "@/modules/savings/hooks/use-planner-state";

type Props = {
  state: PlannerState;
};

export function Playground({ state }: Props) {
  const {
    settings,
    update,
    patch,
    baseProjection,
    sensitivityProjection,
    goalMonthly,
    addDeposit,
    removeDeposit,
  } = state;

  const [goal, setGoal] = useState("10000000");
  const [depositAmt, setDepositAmt] = useState("");
  const [depositNote, setDepositNote] = useState("");
  const [depositDate, setDepositDate] = useState(() => new Date().toLocaleDateString("sv-SE"));

  const goalNum = Number(String(goal).replace(/,/g, "").trim());
  const hasGoal = Number.isFinite(goalNum) && goalNum > 0;
  const needed = useMemo(() => hasGoal ? goalMonthly(goalNum) : 0, [hasGoal, goalNum, goalMonthly]);

  const playgroundActive =
    settings.monthlyContribution !== REAL_ACCOUNT.monthlyContribution ||
    settings.annualRate !== REAL_ACCOUNT.annualRate ||
    settings.monthlyRate !== REAL_ACCOUNT.monthlyRate ||
    settings.termMonths !== REAL_ACCOUNT.termMonths;

  const resetPlaygroundTweaks = () => {
    patch({
      monthlyContribution: REAL_ACCOUNT.monthlyContribution,
      contributionStartDate: REAL_ACCOUNT.contributionStartDate,
      contributionEndDate: REAL_ACCOUNT.contributionEndDate,
      annualRate: REAL_ACCOUNT.annualRate,
      monthlyRate: REAL_ACCOUNT.monthlyRate,
      effectiveAnnualRate: REAL_ACCOUNT.effectiveAnnualRate,
      openingChannel: REAL_ACCOUNT.openingChannel,
      assumeBonus: REAL_ACCOUNT.assumeBonus,
      termMonths: REAL_ACCOUNT.termMonths,
      baseRate: REAL_ACCOUNT.baseRate,
    });
    setGoal("");
  };

  const clearMonthly = () => {
    patch({
      monthlyContribution: 0,
      contributionStartDate: null,
      contributionEndDate: null,
    });
  };

  return (
    <div className="space-y-3">
      {playgroundActive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5">
          <div className="text-xs text-amber-100/90 min-w-0">
            <p className="font-medium">Тоглоомын талбайн тохиргоо нь диаграммд нөлөөлж байна</p>
            <p className="text-amber-200/70 mt-0.5 tabular-nums">
              {settings.monthlyContribution > 0 && (
                <span>Сар бүр {formatMNT(settings.monthlyContribution)}</span>
              )}
              {settings.monthlyContribution > 0 &&
                (settings.annualRate !== REAL_ACCOUNT.annualRate ||
                  settings.monthlyRate !== REAL_ACCOUNT.monthlyRate) &&
                " · "}
              {(settings.annualRate !== REAL_ACCOUNT.annualRate ||
                settings.monthlyRate !== REAL_ACCOUNT.monthlyRate) && (
                <span>Давхардал {settings.monthlyRate}% / сар</span>
              )}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={resetPlaygroundTweaks}>
            <RotateCcw className="h-3.5 w-3.5" />
            Засах тохиргоо
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
            <Zap className="h-4 w-4 text-amber-400" />
            Сэтгэлзүй
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Тэтгэвэрт гарах үеийн одоогийн зам:{" "}
            <span className="text-emerald-400 font-medium">
              {formatMNT(baseProjection.finalBalance)}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                patch({
                  monthlyRate:
                    Math.round((settings.monthlyRate + 0.05) * 100) / 100,
                  annualRate:
                    Math.round((settings.annualRate + 0.5) * 100) / 100,
                })
              }
            >
              +0.05% / сар →{" "}
              {formatMNT(sensitivityProjection.finalBalance, { compact: true })}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                update(
                  "monthlyContribution",
                  Math.round((settings.monthlyContribution + 100_000) * 100) / 100
                )
              }
            >
              +100k / сар
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                update(
                  "monthlyContribution",
                  Math.round((settings.monthlyContribution + 500_000) * 100) / 100
                )
              }
            >
              +500k / сар
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={clearMonthly}
              disabled={settings.monthlyContribution <= 0}
            >
              Сарын турш цэвэрлэх
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                patch({
                  annualRate: REAL_ACCOUNT.annualRate,
                  monthlyRate: REAL_ACCOUNT.monthlyRate,
                  effectiveAnnualRate: REAL_ACCOUNT.effectiveAnnualRate,
                })
              }
              disabled={settings.monthlyRate === REAL_ACCOUNT.monthlyRate}
            >
              Сэтгэлээ сэргээх хурд
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
            <Calculator className="h-4 w-4 text-accent-foreground" />
            Эргээд буцах гол
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>Тэтгэвэрт гарахдаа хуримтлуулсан байх дүн (₮)</Label>
              {goal !== "" && (
                <button
                  type="button"
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setGoal("")}
                >
                  Арилгах
                </button>
              )}
            </div>
            <Input
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 10000000"
            />
          </div>
          <div className="rounded-xl bg-accent border border-border p-4">
            <p className="text-xs text-muted-foreground">Шаардлагатай сар бүр төлбөр</p>
            <p className="text-2xl font-semibold text-accent-foreground tabular-nums mt-1">
              {hasGoal ? formatMNT(needed) : "—"}
            </p>
            <p className="text-[11px] text-muted-foreground mt-1">
              Одоогийн тэнцвэрийн дээр · нас {settings.targetRetirementAge}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!hasGoal}
              onClick={() => {
                update("monthlyContribution", needed);
                if (!settings.contributionStartDate) {
                  update(
                    "contributionStartDate",
                    new Date().toISOString().slice(0, 10)
                  );
                }
              }}
            >
              Энэ сарын хэмжээг хэрэглэнэ үү
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={settings.monthlyContribution <= 0}
              onClick={clearMonthly}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Сарын турш цэвэрлэнэ
            </Button>
          </div>
          {settings.monthlyContribution > 0 && (
            <p className="text-[11px] text-muted-foreground">
              Диаграммад одоогоор сар бүр төлөгддөг хувь нэмрийг ашиглаж байна{" "}
              <span className="text-foreground tabular-nums">
                {formatMNT(settings.monthlyContribution)}
              </span>
              .
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
            <History className="h-4 w-4 text-muted-foreground" />
            Хадгаламжийн бүртгэл
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <CopyAccountNumber
            accountNumber={settings.accountNumber}
            emptyHint="Add the TDBM account number in Controls, then copy it here before you log a transfer."
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Мөнгө (+ хадгаламж / − гаргах)</Label>
              <Input
                value={depositAmt}
                onChange={(e) => setDepositAmt(e.target.value)}
                placeholder="100000"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Банкны үнэ цэнийн өдөр</Label>
              <Input
                type="date"
                value={depositDate}
                onChange={(e) => setDepositDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Тэмдэглэл</Label>
              <Input
                value={depositNote}
                onChange={(e) => setDepositNote(e.target.value)}
                placeholder="Төлбөрийн өсөлт"
              />
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => {
              const n = Number(depositAmt.replace(/,/g, ""));
              if (!Number.isFinite(n) || n === 0 || !depositDate) return;
              addDeposit(n, depositNote || undefined, depositDate);
              setDepositAmt("");
              setDepositNote("");
            }}
          >
            Бодит гүйлгээний бүртгэл
          </Button>

          {settings.depositHistory.length === 0 ? (
            <p className="text-xs text-muted-foreground">Одоогоор хадгаламж бүртгэгдээгүй.</p>
          ) : (
            <ul className="space-y-2 max-h-40 overflow-y-auto">
              {settings.depositHistory.map((d) => (
                <li
                  key={d.id}
                  className="flex justify-between text-xs border-b border-border/80 pb-2"
                >
                  <span className="text-muted-foreground">
                    {d.date}
                    {d.note ? ` · ${d.note}` : ""}
                  </span>
                  <span className={`font-medium tabular-nums ${d.amount >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {d.amount >= 0 ? "+" : ""}{formatMNT(d.amount)}
                  </span>
                  {!(d.source === "spend" && d.id.startsWith("finance-")) && <button
                    type="button"
                    className="text-muted-foreground hover:text-red-400"
                    aria-label={`Арилжааг устгах ${d.date}`}
                    onClick={() => removeDeposit(d.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
