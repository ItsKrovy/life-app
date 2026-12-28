import { addDays, format } from "date-fns";
import { useId, useState } from "react";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { AppData } from "../types";
import { formatMoney, pluralDays } from "../lib/format";
import { spendPreview } from "../lib/spend-preview";

export function SpendPreview(props: Pick<AppData, "expenses" | "revenue" | "bankTransactions" | "dailyBalances" | "bankSwitch"> & {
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
          <h2 id={`${id}-title`}>Хэрэв би зарцуулбал яах вэ...?</h2>
          <p className="foresee-hint">Худалдан авах эсвэл давтагдашгүй зарцуулах төлөвлөгөөг туршаарай. Юу ч хадгалагдахгүй.</p>
        </div>
      </div>
      <div className="spend-preview-controls spend-preview-schedule">
        <label htmlFor={`${id}-timing`}>Хэзээ?</label>
        <select id={`${id}-timing`} value={timing} onChange={(event) => setTiming(event.target.value)}>
          <option value="today">Өнөөдөр</option><option value="tomorrow">Маргааш</option>
          <option value="date">Өдрийг сонгоно уу</option><option value="daily">Өдөр бүр</option>
          <option value="weekly">Долоо хоног бүр</option>
        </select>
        {timing === "date" && <><label htmlFor={`${id}-date`}>Хэрэглэх өдөр</label>
          <input id={`${id}-date`} type="date" min={todayDate} value={date} onChange={(event) => setDate(event.target.value)} /></>}
        {timing === "weekly" && <><label htmlFor={`${id}-weekday`}>Давтагдана</label>
          <select id={`${id}-weekday`} value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
            {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select></>}
      </div>
      <div className="spend-preview-controls">
        <label htmlFor={id}>Дүн {timing === "daily" || timing === "weekly" ? "цаг бүр" : "зарцуулах"} ({props.currency})</label>
        <input id={id} type="number" inputMode="decimal" min="0" step="any" value={value}
          aria-invalid={!valid} onChange={(event) => setValue(event.target.value)} />
        {[50000, 100000, 200000].map((preset) => (
          <button type="button" className="btn secondary" key={preset}
            aria-pressed={valid && amount === preset} onClick={() => setValue(String(preset))}>
            {money(preset)}
          </button>
        ))}
        <button type="button" className="btn secondary" onClick={() => setValue("0")}>Арилгах</button>
      </div>
      {!valid || !result.validSchedule ? <p role="status">{!valid ? "Зуу болон түүнээс дээш хэмжээг оруулна уу." : "Өнөөдөр эсвэл ирээдүйд сонгоно уу."}</p> : (
        <div aria-live="polite" aria-atomic="true">
          <div className="foresee-metrics">
            <div><span>Нийт нэмэлт зардал</span><strong>{money(result.total)}</strong></div>
            <div><span>Зорилготой худалдан авалт</span><strong>{result.dates.length}</strong></div>
            <div><span>Зохион байгуулалтын үлдсэн үлдэгдэл</span><strong>{active ? money(result.survival.remaining) : "—"}</strong></div>
            <div><span>Өдрийн хязгаар</span><strong>{active ? money(props.dailyLimit) : "—"}</strong></div>
            <div><span>Үлдэгдлийг өдөрт хуваавал</span><strong>{active ? money(Math.max(0, result.survival.dailySurvival)) : "—"}</strong></div>
            <div><span>Хэтрэлтийг нөхөх хугацаа</span><strong>{props.dailyLimit > 0 && !result.survival.awaitingBalance ? pluralDays(result.recovery) : "—"}</strong></div>
          </div>
          <p className="foresee-hint spend-preview-result">
            {result.dates.length > 0 ? `${result.dates[0]}${result.dates.length > 1 ? ` дамжуулан ${result.dates[result.dates.length - 1]}` : ""}. ` : "Одоогийн тэнцлийн цонхны дотор ямар ч худалдан авалт байхгүй. "}
            {active ? `Үлдсэн хоногт ногдох өдрийн дундаж ${money(Math.max(0, result.baselineDaily))}-өөс ${money(Math.max(0, result.survival.dailySurvival))} болж өөрчлөгдөнө. ` : ""}
            {active && result.survival.remaining < 0
              ? `Энэ нь таны төлөвлөлтийн тэнцвээс давсан байна ${money(-result.survival.remaining)}.`
              : !active ? "Балансын нөлөөллийг урьдчилан харахын тулд идэвхтэй тэнцвэр, төгсгөлийн өдрийг тохируулах."
              : `Таны үлдсэн мөнгө хангалттай байх ёстой ${pluralDays(result.survival.daysLeft)}, одоо байгаа нөөцийг салгаж байна.`}
            {result.overToday !== null && !result.survival.awaitingBalance
              ? result.overToday > 0
                ? ` Өнөөдрийн хязгаараас ${money(result.overToday)}-өөр хэтэрнэ.`
                : " Өнөөдрийн хязгаарт багтана."
              : ""}
            {result.recovery > 0 && active && result.recovery >= result.survival.daysLeft
              ? " Засах нь энэ тэнцлийн цонхоос гадна үргэлжилнэ." : ""}
          </p>
        </div>
      )}
    </section>
  );
}
