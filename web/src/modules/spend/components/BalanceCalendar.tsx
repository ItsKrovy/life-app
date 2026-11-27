import { addMonths, format, getDaysInMonth, parseISO, startOfMonth } from "date-fns";
import { mn } from "date-fns/locale/mn";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { AppData } from "../types";
import { buildBalanceCalendar } from "../lib/balance-calendar";
import { formatMoney, formatShortAmount } from "../lib/format";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function BalanceCalendar({ data, currency, now }: {
  data: AppData;
  currency: string;
  now: Date;
}) {
  const id = useId();
  const today = format(now, "yyyy-MM-dd");
  const currentMonth = format(now, "yyyy-MM-01");
  const [month, setMonth] = useState(currentMonth);
  const [selectedDate, setSelectedDate] = useState(today);
  const days = useMemo(() => buildBalanceCalendar(data, parseISO(month), parseISO(today)), [data, month, today]);
  const selected = days.find((day) => day.date === selectedDate);
  const snapshot = selected?.snapshot;
  const monthDate = parseISO(month);
  const offset = (monthDate.getDay() + 6) % 7;
  const cells = Array.from({ length: Math.ceil((offset + days.length) / 7) * 7 }, (_, index) => days[index - offset]);
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });

  function changeMonth(delta: number) {
    const next = startOfMonth(addMonths(monthDate, delta));
    const day = Math.min(parseISO(selectedDate).getDate(), getDaysInMonth(next));
    next.setDate(day);
    const date = format(next, "yyyy-MM-dd");
    setMonth(format(next, "yyyy-MM-01"));
    setSelectedDate(date > today ? today : date);
  }

  return (
    <section className="card balance-calendar" aria-labelledby={`${id}-title`}>
      <div className="balance-calendar-header">
        <div>
          <h2 id={`${id}-title`}><CalendarDays size={18} aria-hidden="true" /> Захидалтын календарь</h2>
          <p>Банкны тэнцлийн зургийг үзэх өдөр сонгоно уу.</p>
        </div>
        <button type="button" className="btn secondary" onClick={() => { setMonth(currentMonth); setSelectedDate(today); }}>Өнөөдөр</button>
      </div>
      <div className="balance-calendar-layout">
        <div className="balance-calendar-month">
          <div className="balance-calendar-navigation">
            <button type="button" className="btn secondary" aria-label="Өмнөх сар" onClick={() => changeMonth(-1)}>
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <h3 aria-live="polite" id={`${id}-month`}>{format(monthDate, "yyyy 'оны' M-'р' 'сар'")}</h3>
            <button type="button" className="btn secondary" aria-label="Дараа сар" disabled={month >= currentMonth} onClick={() => changeMonth(1)}>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          <table className="balance-calendar-table" aria-labelledby={`${id}-month`}>
            <thead><tr>{WEEKDAYS.map((day) => <th key={day} scope="col"><abbr title={day}>{day.slice(0, 3)}</abbr></th>)}</tr></thead>
            <tbody>{Array.from({ length: cells.length / 7 }, (_, week) => (
              <tr key={week}>{cells.slice(week * 7, week * 7 + 7).map((day, index) => (
                <td key={day?.date ?? `empty-${index}`}>
                  {day && <button
                    type="button"
                    className={`balance-calendar-day${day.snapshot ? day.carried ? " is-carried" : " is-reported" : ""}`}
                    disabled={day.future}
                    aria-pressed={day.date === selectedDate}
                    aria-current={day.date === today ? "date" : undefined}
                    aria-label={`${format(parseISO(day.date), "yyyy.MM.dd, EEEE 'гараг'", { locale: mn })}, ${day.future ? "ирээдүйн дата" : day.snapshot ? `${money(day.snapshot.balance)}${day.carried ? ", үргэлжлүүлэв" : ", банк мэдээлсэн"}` : "бүртгэлгүй үлдэгдэл"}`}
                    onClick={() => setSelectedDate(day.date)}
                  >
                    <span>{parseISO(day.date).getDate()}</span>
                    <span className="balance-calendar-amount">{day.snapshot ? formatShortAmount(day.snapshot.balance) : "—"}</span>
                  </button>}
                </td>
              ))}</tr>
            ))}</tbody>
          </table>
          <div className="balance-calendar-legend">
            <span className="is-reported">Банк мэдээлсэн</span>
            <span className="is-carried">Урьдчилан авчрах</span>
            <span>Санхүүжилт {currency}</span>
          </div>
        </div>
        <div className="balance-calendar-snapshot" role="region" aria-label="Төлбөрийн дүрс" aria-live="polite" aria-atomic="true">
          <h3>Төлбөрийн дүрс</h3>
          <p className="balance-calendar-date">{format(parseISO(selectedDate), "yyyy.MM.dd, EEEE 'гараг'", { locale: mn })}</p>
          {snapshot ? <>
            <p className="balance-calendar-value">{money(snapshot.balance)}</p>
            <span className="balance-calendar-badge">{selected?.carried ? "Урьдчилан авчрах" : selectedDate === today ? "Банкны сүүлийн үеийн тайлан" : "Өдрийн сүүлчийн банкны тайлан"}</span>
            <p className="balance-calendar-source">
              {selected?.carried ? "Энэ өдөр банкны шинэ тайлан байхгүй. Сүүлийн мэдээ " : "Мэдээлэл "}
              {format(parseISO(snapshot.observedOn), "yyyy.MM.dd")} дээр {format(parseISO(snapshot.observedAt), "HH:mm")}.
            </p>
          </> : <p className="balance-calendar-empty">Энэ өдрийн хувьд банкны үлдэгдэл бүртгэгдээгүй. Нөөцийн түүх таны анхны хадгалагдсан банк SMS-оос эхэлнэ.</p>}
          <dl className="balance-calendar-totals">
            <div><dt>Төлөвлөсөн орлого</dt><dd>{money(selected?.income ?? 0)}</dd></div>
            <div><dt>Мэдээлэл гарсан</dt><dd>{money(selected?.outgoing ?? 0)}</dd></div>
            <div><dt>Банкны гүйлгээ</dt><dd>{selected?.transactions ?? 0}</dd></div>
          </dl>
        </div>
      </div>
      <p className="balance-calendar-note">Саруулсан банкны SMS тэнцвэр, түүний дотор цент. Шинэ тайлангүй өдрүүд нь хамгийн сүүлд мэдэгдсэн тэнцвэртэй байдаг. Таны SMS хязгаараас доош гүйлгээ дараагийн банкны тайланг хүртэл алга байж болно.</p>
    </section>
  );
}
