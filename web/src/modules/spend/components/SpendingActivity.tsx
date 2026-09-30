import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { addDays, format } from "date-fns";
import {
  ArrowUpRight,
  Receipt,
  Utensils,
  Bus,
  ShoppingBag,
  HeartPulse,
  Zap,
  CircleDollarSign,
  type LucideIcon,
} from "lucide-react";
import {
  type Expense,
  getCategory,
  isSavingsExpense,
  isSelfTaxExpense,
} from "../types";
import { formatMoney } from "../lib/format";
import { totalOnDate } from "../lib/stats";

const categoryIcons: Partial<Record<Expense["category"], LucideIcon>> = {
  food: Utensils,
  transport: Bus,
  shopping: ShoppingBag,
  health: HeartPulse,
  self_tax: Zap,
  savings: CircleDollarSign,
};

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
            <p className="v2-eyebrow">THE BIGGER PICTURE</p>
            <h2>Spending rhythm</h2>
          </div>
          <select
            aria-label="Spending chart period"
            value={period}
            onChange={(e) => setPeriod(Number(e.target.value))}
          >
            <option value={7}>Last 7 days</option>
            <option value={14}>Last 14 days</option>
          </select>
        </header>
        <div className="v2-chart-summary">
          <strong>{formatMoney(total, currency)}</strong>
          <span>over the last {period} days</span>
        </div>
        <div
          className="v2-bar-chart"
          role="img"
          aria-label={`Spending over the last ${period} days: ${days.map((d) => `${format(d.date, "MMM d")}: ${formatMoney(d.amount, currency)}`).join("; ")}`}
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
                    title={`${format(d.date, "MMM d")}: ${formatMoney(d.amount, currency)}`}
                  />
                </div>
                <span>
                  {period === 7 ? format(d.date, "EEEEE") : format(d.date, "d")}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="v2-chart-key">
          <span>
            <i />
            Daily spending
          </span>
          <span>
            <i className="amber" />
            Over daily limit
          </span>
          {total === 0 && <span>No expenses yet</span>}
        </div>
      </section>
      <section className="v2-panel">
        <header className="v2-panel-heading">
          <div>
            <p className="v2-eyebrow">THE LITTLE THINGS ADD UP</p>
            <h2>Recent activity</h2>
          </div>
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "expenses" }}
            className="v2-text-link"
          >
            View all
            <ArrowUpRight size={15} />
          </Link>
        </header>
        <div className="v2-recent-list">
          {recent.length ? (
            recent.map((expense) => {
              const category = getCategory(expense.category);
              const Icon = categoryIcons[expense.category] ?? Receipt;
              const transfer =
                isSavingsExpense(expense) || isSelfTaxExpense(expense);
              return (
                <div className="v2-transaction" key={expense.id}>
                  <span
                    className={`v2-transaction-icon cat-${expense.category}`}
                  >
                    <Icon size={18} />
                  </span>
                  <div>
                    <strong>{expense.note || category.label}</strong>
                    <span>
                      {category.label} ·{" "}
                      {format(new Date(`${expense.date}T12:00:00`), "MMM d")}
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
              <h3>Your story starts here</h3>
              <p>
                Record your first expense.
                <br />
                We’ll help you see the patterns.
              </p>
              <Link
                to="/$module/$"
                params={{ module: "spend", _splat: "expenses" }}
                className="v2-text-link"
              >
                Add an expense <ArrowUpRight size={15} />
              </Link>
            </div>
          )}
        </div>
        <div className="v2-panel-footnote">
          A clearer picture with every entry.
        </div>
      </section>
    </div>
  );
}
