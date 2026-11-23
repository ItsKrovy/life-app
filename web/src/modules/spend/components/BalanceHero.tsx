import { ArrowUpRight, ArrowDownRight, Wallet } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { formatMoney, pluralDays } from "../lib/format";

type Props = {
  bankBalance?: { amount: number; observedOn: string };
  remaining: number | null;
  spent: number;
  total: number;
  daysLeft: number;
  today: number;
  dailyLimit: number;
  safe: number | null;
  currency: string;
  forecast: boolean;
  cashDeficit?: number;
};
export function BalanceHero({
  bankBalance,
  remaining,
  spent,
  total,
  daysLeft,
  today,
  dailyLimit,
  safe,
  currency,
  forecast,
  cashDeficit = 0,
}: Props) {
  const used =
    total > 0 ? Math.min(100, Math.max(0, (spent / total) * 100)) : 0;
  const cashShort = forecast && cashDeficit > 0;
  const over = cashShort || (dailyLimit > 0 && today > dailyLimit);
  const title = forecast
    ? "Projected cycle budget remaining"
    : bankBalance
      ? "Last reported bank balance"
      : "Cycle budget remaining";
  return (
    <div className="v2-balance-grid">
      <section className="v2-balance-hero" aria-label={title}>
        <div className="v2-hero-top">
          <span>
            <Wallet size={17} aria-hidden="true" />
            {title}
          </span>
          {remaining !== null && (
            <span className="v2-window-pill">{pluralDays(daysLeft)} left in cycle</span>
          )}
        </div>
        <div className="v2-balance-value">
          {bankBalance
            ? formatMoney(bankBalance.amount, currency, { precise: true })
            : remaining === null ? "—" : formatMoney(remaining, currency)}
        </div>
        {!forecast && (
          <p className="v2-balance-source">
            {bankBalance ? (
              <>
                Bank SMS · <time dateTime={bankBalance.observedOn}>{format(parseISO(bankBalance.observedOn), "MMM d, yyyy")}</time>
              </>
            ) : "No bank balance reported yet."}
          </p>
        )}
        {remaining !== null && (
          <div className="v2-balance-progress">
            <div>
              <span>{formatMoney(spent, currency)} spent this cycle</span>
              {total > 0 && <span>{Math.round(used)}% of cycle budget used</span>}
            </div>
            {total > 0 && (
              <div className="v2-progress-track" aria-hidden="true">
                <div style={{ width: `${used}%` }} />
              </div>
            )}
          </div>
        )}
        <div className="v2-hero-bottom">
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "settings" }}
          >
            {remaining === null ? "Set up budget" : "Budget settings"}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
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
