import { useId, useState } from "react";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { Expense, RevenueConfig } from "../types";
import { formatMoney, pluralDays } from "../lib/format";
import { spendPreview } from "../lib/spend-preview";

export function SpendPreview(props: {
  expenses: Expense[];
  revenue: RevenueConfig;
  dailyLimit: number;
  subscriptions?: SubscriptionsData | null;
  currency: string;
  now: Date;
}) {
  const id = useId();
  const [value, setValue] = useState("200000");
  const amount = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  const result = spendPreview({ ...props, amount: valid ? amount : 0 });
  const active = result.survival.status === "active";
  const money = (amount: number) => formatMoney(amount, props.currency);
  return (
    <section className="card foresee-card spend-preview" aria-labelledby={`${id}-title`}>
      <div className="foresee-head">
        <div>
          <h2 id={`${id}-title`}>What if I spend today?</h2>
          <p className="foresee-hint">Preview an extra purchase on top of today's spending. Nothing is saved.</p>
        </div>
      </div>
      <div className="spend-preview-controls">
        <label htmlFor={id}>Extra spending ({props.currency})</label>
        <input id={id} type="number" inputMode="decimal" min="0" step="1000" value={value}
          aria-invalid={!valid} onChange={(event) => setValue(event.target.value)} />
        {[50000, 100000, 200000].map((preset) => (
          <button type="button" className="btn secondary" key={preset}
            aria-pressed={valid && amount === preset} onClick={() => setValue(String(preset))}>
            {money(preset)}
          </button>
        ))}
        <button type="button" className="btn secondary" onClick={() => setValue("0")}>Clear</button>
      </div>
      {!valid ? <p role="status">Enter an amount of zero or more.</p> : (
        <div aria-live="polite" aria-atomic="true">
          <div className="foresee-metrics">
            <div><span>Today's total</span><strong>{money(result.today)}</strong></div>
            <div><span>Remaining planning balance</span><strong>{active ? money(result.survival.remaining) : "—"}</strong></div>
            <div><span>Available per day</span><strong>{active ? money(Math.max(0, result.survival.dailySurvival)) : "—"}</strong></div>
            <div><span>No-spend recovery</span><strong>{props.dailyLimit > 0 && !result.survival.awaitingBalance ? pluralDays(result.recovery) : "—"}</strong></div>
          </div>
          <p className="foresee-hint spend-preview-result">
            {active && result.survival.remaining < 0
              ? `This exceeds your planning balance by ${money(-result.survival.remaining)}.`
              : !active ? "Set an active balance and end date to preview the balance impact."
              : `Your remaining money must last ${pluralDays(result.survival.daysLeft)}, with existing reserves held aside.`}
            {result.overToday !== null && !result.survival.awaitingBalance
              ? result.overToday > 0 ? ` Today would be ${money(result.overToday)} over the daily limit.` : " Today stays within the daily limit."
              : ""}
            {result.recovery > 0 && active && result.recovery >= result.survival.daysLeft
              ? " Recovery would extend beyond this balance window." : ""}
          </p>
        </div>
      )}
    </section>
  );
}
