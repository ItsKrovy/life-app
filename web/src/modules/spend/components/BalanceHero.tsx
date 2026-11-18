import { ArrowUpRight, ArrowDownRight, Wallet } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { formatMoney } from "../lib/format";
import type { DailyBankBalance } from "../types";

type Props = {
  remaining: number | null;
  spent: number;
  total: number;
  daysLeft: number;
  today: number;
  dailyLimit: number;
  safe: number | null;
  currency: string;
  forecast: boolean;
  bankBalance: DailyBankBalance | null;
  cashDeficit?: number;
};
export function BalanceHero({
  remaining,
  spent,
  total,
  daysLeft,
  today,
  dailyLimit,
  safe,
  currency,
  forecast,
  bankBalance,
  cashDeficit = 0,
}: Props) {
  const used =
    total > 0 ? Math.min(100, Math.max(0, (spent / total) * 100)) : 0;
  const cashShort = forecast && cashDeficit > 0;
  const over = cashShort || (dailyLimit > 0 && today > dailyLimit);
  return (
    <div className="v2-balance-grid">
      <section className="v2-balance-hero">
        <div className="v2-hero-top">
          <span>
            <Wallet size={17} />
            {forecast ? "PROJECTED BALANCE" : "YOUR SPENDING BALANCE"}
          </span>
          <span className="v2-window-pill">
            {remaining === null
              ? "Let’s get started"
              : `${daysLeft} days to go`}
          </span>
        </div>
        <div className="v2-balance-value">
          {remaining === null
            ? "A fresh start."
            : formatMoney(remaining, currency)}
        </div>
        {bankBalance && !forecast && (
          <p className="v2-bank-balance" aria-live="polite">
            Bank balance <strong>{formatMoney(bankBalance.balance, currency, { precise: true })}</strong>
            {' · '}{format(parseISO(bankBalance.observedOn), "MMM d")}
          </p>
        )}
        <div className="v2-balance-progress">
          <div>
            <span>{formatMoney(spent, currency)} spent this cycle</span>
            <span>{Math.round(used)}% used</span>
          </div>
          <div className="v2-progress-track">
            <div style={{ width: `${used}%` }} />
          </div>
        </div>
        <div className="v2-hero-bottom">
          <span>
            <span className="v2-live-dot" />
            {remaining === null
              ? "Your next chapter starts here"
              : "One day at a time"}
          </span>
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "settings" }}
          >
            {remaining === null ? "Set up balance" : "Manage balance"}
            <ArrowUpRight size={16} />
          </Link>
        </div>
        <span className="v2-hero-orbit" aria-hidden="true" />
      </section>
      <div className="v2-daily-cards">
        <section className={`v2-daily-card ${over ? "is-over" : ""}`}>
          <div>
            <span className="v2-metric-icon">
              <ArrowUpRight size={19} />
            </span>
            <span>{forecast ? "Projected daily average" : "Spent today"}</span>
            <span className={`v2-status-pill ${over ? "critical" : ""}`}>
              {cashShort ? "Cash shortfall" : dailyLimit > 0
                ? over
                  ? "Over limit"
                  : "Within limit"
                : "No limit set"}
            </span>
          </div>
          <strong>{formatMoney(today, currency)}</strong>
          <p>
            {cashShort
              ? `Cash is ${formatMoney(cashDeficit, currency)} short of funding future planned days.`
              : dailyLimit > 0
              ? `${formatMoney(Math.abs(dailyLimit - today), currency)} ${over ? "above" : "left under"} your daily limit`
              : "Add a daily limit in Settings to track your pace."}
          </p>
        </section>
        <section className="v2-daily-card">
          <div>
            <span className="v2-metric-icon positive">
              <ArrowDownRight size={19} />
            </span>
            <span>Spendable after marked bills</span>
          </div>
          <strong>{safe === null ? "—" : formatMoney(safe, currency)}</strong>
          <p>
            {safe === null
              ? "Set up your balance to see your available budget."
              : "Your available buffer after explicitly marked bills."}
          </p>
        </section>
      </div>
    </div>
  );
}
