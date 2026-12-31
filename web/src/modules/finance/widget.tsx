import { lazy, Suspense, useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  ArrowRightIcon,
  CaretDownIcon,
  EyeIcon,
  EyeSlashIcon,
  PencilSimpleIcon,
  TrendDownIcon,
  TrendUpIcon,
  CalendarBlankIcon,
} from "@phosphor-icons/react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Car,
  Clapperboard,
  HeartPulse,
  PiggyBank,
  ReceiptText,
  ShoppingBasket,
  Utensils,
} from "lucide-react";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { lifetimeExpenses } from "@/modules/spend/lib/archive";
import { bankRefundOptions } from "@/modules/spend/lib/bank-refund";
import { formatMoney } from "@/modules/spend/lib/format";
import { buildSpendView } from "@/modules/spend/lib/mobile-snapshot";
import { dailySeries, sum } from "@/modules/spend/lib/stats";
import { describeTransaction, TransactionDetails } from "./transaction-details";
import type { AppData } from "@/modules/spend/types";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";

const Trend = lazy(() => import("./spending-trend"));
type View = ReturnType<typeof buildSpendView>;
type History = ReturnType<typeof dailySeries>;

function Balance({ data, view, history }: { data: AppData; view: View; history: History }) {
  const [hidden, setHidden] = useState(false);
  const { balanceComparison, survival, currency } = view;
  const bank = balanceComparison.basis === "bank" && balanceComparison.currentBalance !== null;
  const balance = bank
    ? balanceComparison.currentBalance
    : survival.status === "active"
      ? survival.remaining
      : null;
  const monthly = history.slice(-30);
  const received = sum(
    (data.bankTransactions ?? [])
      .filter(
        (row) =>
          row.direction === "income" && row.date >= monthly[0].date && row.date <= balanceComparison.today,
      )
      .map((row) => row.amount),
  );
  const spent = sum(monthly.map((row) => row.total));
  const display = (amount: number) => (hidden ? "••••••" : formatMoney(amount, currency, { precise: true }));
  return (
    <section className="balance">
      <div className="balance-label">
        {bank || balance === null ? "Дансны үлдэгдэл" : "Төсвийн үлдэгдэл"}
        <button
          type="button"
          className="icon"
          aria-label={hidden ? "Үлдэгдэл харуулах" : "Үлдэгдэл нуух"}
          onClick={() => setHidden(!hidden)}
        >
          {hidden ? <EyeSlashIcon size={20} /> : <EyeIcon size={20} />}
        </button>
      </div>
      <strong data-testid="balance">{balance === null ? "—" : display(balance)}</strong>
      <span className="balance-source">
        {bank
          ? "Банк · " + balanceComparison.currentObservedOn
          : balance === null
            ? "Банкны үлдэгдэл хараахан бүртгэгдээгүй"
            : "Одоогийн мөчлөгийн тооцоо"}
      </span>
      <div className="flows" role="group" aria-label="Сүүлийн 30 хоног">
        <Link to="/$module/$" params={{ module: "spend", _splat: "transactions" }}>
          <i>
            <ArrowDownLeftIcon size={18} weight="bold" />
          </i>
          <span>
            Дансанд орсон · 30 хоног<b>{display(received)}</b>
          </span>
        </Link>
        <Link to="/$module/$" params={{ module: "spend", _splat: "analytics" }}>
          <i>
            <ArrowUpRightIcon size={18} weight="bold" />
          </i>
          <span>
            Зарлага · 30 хоног<b>{display(spent)}</b>
          </span>
        </Link>
      </div>
    </section>
  );
}

function Budget({ view }: { view: View }) {
  const { todayTotal: spent, dailyLimit, currency, todayLeft: left } = view;
  const percent = dailyLimit > 0 ? Math.round((100 * spent) / dailyLimit) : null;
  const over = left !== null && left < 0;
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });
  return (
    <section className={"panel budget" + (over ? " over" : "")}>
      <div className="panel-head">
        <h2>Өдрийн төсөв</h2>
        <Link
          className="icon edit"
          aria-label="Төсөв засах"
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
        >
          <PencilSimpleIcon size={18} />
        </Link>
      </div>
      <div className="budget-body">
        <div className="donut">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" pathLength="100" stroke="var(--track)" />
            <circle
              cx="60"
              cy="60"
              r="52"
              pathLength="100"
              stroke="currentColor"
              strokeLinecap="round"
              strokeDasharray={Math.min(100, percent ?? (over ? 100 : 0)) + " 100"}
              opacity={spent ? 1 : 0}
            />
          </svg>
          <div>
            <strong>{percent === null ? "—" : (percent > 999 ? "999+" : percent) + "%"}</strong>
            <small>
              {percent === null ? (view.hasHardLimit ? "Хязгаар 0" : "Хязгаар алга") : "ашигласан"}
            </small>
          </div>
        </div>
        <div className="legend">
          <div>
            <span>Зарцуулсан</span>
            <b>{money(spent)}</b>
          </div>
          <div>
            <span>{over ? "Хэтэрсэн" : "Үлдсэн"}</span>
            <b>{left === null ? "—" : money(Math.abs(left))}</b>
          </div>
        </div>
      </div>
      <div className="budget-base">
        <span>Өдрийн хязгаар</span>
        <b>
          {view.hasHardLimit
            ? money(dailyLimit)
            : view.muteWarnings
              ? "Үлдэгдэл хүлээж байна"
              : "Тохируулаагүй"}
        </b>
      </div>
    </section>
  );
}

function SpendingChart({ history, currency }: { history: History; currency: string }) {
  const [period, setPeriod] = useState(7);
  const series = history.slice(-period).map((day) => ({
    label: Number(day.date.slice(5, 7)) + "/" + day.date.slice(8),
    amount: day.total,
  }));
  const total = sum(series.map((day) => day.amount));
  const previous = sum(history.slice(-period * 2, -period).map((day) => day.total));
  const change = previous ? ((total - previous) / previous) * 100 : 0;
  return (
    <section className="panel trend">
      <div className="panel-head">
        <h2>Зарлагын тойм</h2>
        <label className="range">
          <CalendarBlankIcon size={16} />
          <span>{period} хоног</span>
          <CaretDownIcon size={14} />
          <select
            aria-label="Графикийн хугацаа"
            value={period}
            onChange={(e) => setPeriod(Number(e.target.value))}
          >
            {[7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} хоног
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="chart-total">
        <strong>{formatMoney(total, currency, { precise: true })}</strong>
        {previous > 0 && (
          <span className={change > 0 ? "rise" : "fall"} title={"Өмнөх " + period + " хоногтой харьцуулахад"}>
            {change === 0 ? null : change > 0 ? (
              <TrendUpIcon size={15} weight="bold" />
            ) : (
              <TrendDownIcon size={15} weight="bold" />
            )}
            {Math.abs(change).toFixed(1)}%
          </span>
        )}
        {previous > 0 && <small>өмнөх {period} хоногоос</small>}
      </div>
      <Suspense fallback={<div className="chart" />}>
        <Trend series={series} currency={currency} />
      </Suspense>
    </section>
  );
}

const categoryIcons = new Map([
  ["transport", Car],
  ["food", Utensils],
  ["shopping", ShoppingBasket],
  ["bills", ReceiptText],
  ["health", HeartPulse],
  ["entertainment", Clapperboard],
  ["savings", PiggyBank],
]);

function Recent({ view, data }: { view: View; data: AppData }) {
  const [selected, setSelected] = useState<string | null>(null);
  const refunds = useMemo(() => bankRefundOptions(data), [data]);
  const ledger = { module: "spend", _splat: "transactions" };
  return (
    <section className="panel recent">
      <div className="panel-head">
        <h2>Сүүлийн гүйлгээ</h2>
        <Link className="more" to="/$module/$" params={ledger}>
          Бүгд <ArrowRightIcon size={17} />
        </Link>
      </div>
      <div className="row-list">
        {view.transactions.slice(0, 5).map((row) => {
          const { incoming, category, amount, title, refunded } = describeTransaction(row, data.settings, refunds);
          const Icon = incoming ? ArrowDownLeft : (categoryIcons.get(row.category) ?? ArrowUpRight);
          const tone = incoming ? "mint" : row.category === "food" ? "sand" : "sky";
          return (
            <button type="button" key={row.id} className="list-row entry" onClick={() => setSelected(row.id)}>
              <span className={"tile " + tone}>
                <Icon size={20} />
              </span>
              <span className="row-copy">
                <b>{title}</b>
                <small>
                  {row.date === view.balanceComparison.today ? "Өнөөдөр" : row.date}{" "}
                  {refunded ? "· Буцаасан" : ""}
                </small>
              </span>
              <span className="category">{category}</span>
              <b className={incoming ? "positive" : undefined}>{amount}</b>
            </button>
          );
        })}
      </div>
      {selected && <TransactionDetails id={selected} onClose={() => setSelected(null)} />}
      {!view.transactions.length && <p className="empty">Гүйлгээ бүртгэгдээгүй байна.</p>}
    </section>
  );
}

export function FinanceOverview({ day, subscriptions }: { day: number; subscriptions: SubscriptionsData }) {
  const { data } = useAppData();
  const view = useMemo(() => buildSpendView(data, new Date(day), subscriptions), [data, day, subscriptions]);
  const history = useMemo(() => {
    const since = format(subDays(day, 59), "yyyy-MM-dd");
    return dailySeries(
      lifetimeExpenses(data).filter((row) => row.date >= since),
      60,
      new Date(day),
    );
  }, [data, day]);
  return (
    <>
      <Balance data={data} view={view} history={history} />
      <Budget view={view} />
      <SpendingChart history={history} currency={view.currency} />
      <Recent view={view} data={data} />
    </>
  );
}
