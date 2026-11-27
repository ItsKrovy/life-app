import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { addDays, format } from "date-fns";
import { mn } from "date-fns/locale/mn";
import {
  ArrowUpRight,
  Receipt,
} from "lucide-react";
import {
  type Expense,
  getCategory,
  isSavingsExpense,
  isSelfTaxExpense,
} from "../types";
import { formatMoney } from "../lib/format";
import { totalOnDate } from "../lib/stats";
import { useSettings } from '../hooks/useFinance';

export function SpendingActivity({
  expenses,
  currency,
  dailyLimit,
}: {
  expenses: Expense[];
  currency: string;
  dailyLimit: number;
}) {
  const [period, setPeriod] = useState(7);
  const { data: settings } = useSettings();
  const today = new Date();
  const days = Array.from({ length: period }, (_, index) => {
    const date = addDays(today, index - period + 1);
    return { date, amount: totalOnDate(expenses, date) };
  });
  const max = Math.max(dailyLimit, ...days.map((d) => d.amount), 10000);
  const total = days.reduce((sum, d) => sum + d.amount, 0);
  const recent = [...expenses]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .slice(0, 4);
  return (
    <div className="v2-activity-grid">
      <section className="v2-panel">
        <header className="v2-panel-heading">
          <div>
            <p className="v2-eyebrow">ЗАРЛАГЫН ТОЙМ</p>
            <h2>Хэрэглээний ритм</h2>
          </div>
          <select
            aria-label="Зардлын диаграммын үе"
            value={period}
            onChange={(e) => setPeriod(Number(e.target.value))}
          >
            <option value={7}>Сүүлийн 7 өдөр</option>
            <option value={14}>Сүүлийн 14 өдөр</option>
          </select>
        </header>
        <div className="v2-chart-summary">
          <strong>{formatMoney(total, currency)}</strong>
          <span>сүүлийн хугацаанд {period} өдрүүд</span>
        </div>
        <div
          className="v2-bar-chart"
          role="img"
          aria-label={`Сүүлийн үеийн зардал ${period} өдрүүд: ${days.map((d) => `${format(d.date, "M-'р' 'сарын' d")}: ${formatMoney(d.amount, currency)}`).join("; ")}`}
        >
          <div className="v2-chart-grid">
            <span>{formatMoney(max, currency)}</span>
            <span>{formatMoney(max / 2, currency)}</span>
            <span>0</span>
          </div>
          <div className="v2-bars">
            {days.map((d, index) => (
              <div
                key={index}
                className={`v2-bar-column ${index === period - 1 ? "today" : ""}`}
              >
                <div className="v2-bar-space">
                  <div
                    className={`v2-bar ${dailyLimit > 0 && d.amount > dailyLimit ? "over" : ""}`}
                    style={{
                      height: `${Math.max(d.amount ? 3 : 0, (d.amount / max) * 100)}%`,
                    }}
                    title={`${format(d.date, "M-'р' 'сарын' d")}: ${formatMoney(d.amount, currency)}`}
                  />
                </div>
                <span>
                  {period === 7 ? format(d.date, "EEEEEE", { locale: mn }) : format(d.date, "d")}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="v2-chart-key">
          <span>
            <i />
            Өдөр тутмын зардал
          </span>
          <span>
            <i className="amber" />
            Өдрийн хязгаараас хэтэрсэн
          </span>
          {total === 0 && <span>Зарлага бүртгээгүй байна</span>}
        </div>
      </section>
      <section className="v2-panel">
        <header className="v2-panel-heading">
          <div>
            <p className="v2-eyebrow">СҮҮЛИЙН ЗАРЛАГА</p>
            <h2>Сүүлийн үйл ажиллагаа</h2>
          </div>
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "expenses" }}
            className="v2-text-link"
          >
            Бүгдийг харах
            <ArrowUpRight size={15} />
          </Link>
        </header>
        <div className="v2-recent-list">
          {recent.length ? (
            recent.map((expense) => {
              const category = getCategory(expense.category, settings);
              const transfer =
                isSavingsExpense(expense) || isSelfTaxExpense(expense);
              return (
                <div className="v2-transaction" key={expense.id}>
                  <span
                    className="v2-transaction-icon"
                    style={{ background: `${category.color}22`, color: category.color }}
                  >
                    {category.emoji}
                  </span>
                  <div>
                    <strong>{expense.note || category.label}</strong>
                    <span>
                      {category.label} ·{" "}
                      {format(new Date(`${expense.date}T12:00:00`), "M-'р' 'сарын' d")}
                    </span>
                  </div>
                  <b>
                    {transfer ? "↗ " : "−"}
                    {formatMoney(expense.amount, currency)}
                  </b>
                </div>
              );
            })
          ) : (
            <div className="v2-empty">
              <Receipt size={28} />
              <h3>Таны түүх эндээс эхэлнэ</h3>
              <p>
                Анхны зардлаа бүртгээрэй.
                <br />
                Бид танд загварыг харахыг тусална.
              </p>
              <Link
                to="/$module/$"
                params={{ module: "spend", _splat: "expenses" }}
                className="v2-text-link"
              >
                Зардлыг нэмэх <ArrowUpRight size={15} />
              </Link>
            </div>
          )}
        </div>
        <div className="v2-panel-footnote">
          Зохиол бүрт илүү тод дүр зураг.
        </div>
      </section>
    </div>
  );
}
