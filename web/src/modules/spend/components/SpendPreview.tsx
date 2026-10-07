import { addDays, format } from "date-fns";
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
  const [timing, setTiming] = useState("today");
  const [date, setDate] = useState(format(props.now, "yyyy-MM-dd"));
  const [weekday, setWeekday] = useState(0);
  const todayDate = format(props.now, "yyyy-MM-dd");
  const startDate = timing === "tomorrow" ? format(addDays(props.now, 1), "yyyy-MM-dd")
    : timing === "date" ? date : todayDate;
  const amount = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  const result = spendPreview({ ...props, amount: valid ? amount : 0, schedule: {
    frequency: timing === "daily" || timing === "weekly" ? timing : "once", startDate, weekday,
  } });
  const active = result.survival.status === "active";
  const money = (amount: number) => formatMoney(amount, props.currency);
  return (
    <section className="card foresee-card spend-preview" aria-labelledby={`${id}-title`}>
      <div className="foresee-head">
        <div>
          <h2 id={`${id}-title`}>What if I spend…?</h2>
          <p className="foresee-hint">Try a purchase or a recurring spending plan. Nothing is saved.</p>
        </div>
      </div>
      <div className="spend-preview-controls spend-preview-schedule">
        <label htmlFor={`${id}-timing`}>When?</label>
        <select id={`${id}-timing`} value={timing} onChange={(event) => setTiming(event.target.value)}>
          <option value="today">Today</option><option value="tomorrow">Tomorrow</option>
          <option value="date">Choose a date</option><option value="daily">Every day</option>
          <option value="weekly">Every week</option>
        </select>
        {timing === "date" && <><label htmlFor={`${id}-date`}>Spending date</label>
          <input id={`${id}-date`} type="date" min={todayDate} value={date} onChange={(event) => setDate(event.target.value)} /></>}
        {timing === "weekly" && <><label htmlFor={`${id}-weekday`}>Repeat on</label>
          <select id={`${id}-weekday`} value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
            {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select></>}
      </div>
      <div className="spend-preview-controls">
        <label htmlFor={id}>Amount {timing === "daily" || timing === "weekly" ? "each time" : "to spend"} ({props.currency})</label>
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
      {!valid || !result.validSchedule ? <p role="status">{!valid ? "Enter an amount of zero or more." : "Choose today or a future date."}</p> : (
        <div aria-live="polite" aria-atomic="true">
          <div className="foresee-metrics">
            <div><span>Total extra spending</span><strong>{money(result.total)}</strong></div>
            <div><span>Planned purchases</span><strong>{result.dates.length}</strong></div>
            <div><span>Remaining planning balance</span><strong>{active ? money(result.survival.remaining) : "—"}</strong></div>
            <div><span>Available per day</span><strong>{active ? money(Math.max(0, result.survival.dailySurvival)) : "—"}</strong></div>
            <div><span>No-spend recovery equivalent</span><strong>{props.dailyLimit > 0 && !result.survival.awaitingBalance ? pluralDays(result.recovery) : "—"}</strong></div>
          </div>
          <p className="foresee-hint spend-preview-result">
            {result.dates.length > 0 ? `${result.dates[0]}${result.dates.length > 1 ? ` through ${result.dates[result.dates.length - 1]}` : ""}. ` : "No purchases fall within the current balance window. "}
            {active ? `Available per day changes from ${money(Math.max(0, result.baselineDaily))} to ${money(Math.max(0, result.survival.dailySurvival))}. ` : ""}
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
