import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { ArrowRight, Clapperboard, House, Laptop, Phone, ReceiptText, Zap } from "lucide-react";
import { DataLoading } from "@/components/ui/data-loading";
import { FastingWidget } from "@/modules/fasting/widget";
import { FinanceOverview } from "@/modules/finance/widget";
import { LoanWidget } from "@/modules/loans/overview";
import { MoviesWidget } from "@/modules/movies/widget";
import { NotesWidget } from "@/modules/notes/widget";
import { SavingsWidget } from "@/modules/savings/widget";
import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";
import { formatMoney } from "@/modules/spend/lib/format";
import { billAmount, daysUntil, upcomingSchedules } from "@/modules/subscriptions/lib/calc";
import { billOriginalAmount } from "@/modules/subscriptions/lib/discount";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import type { Category, SubscriptionsData } from "@/modules/subscriptions/lib/types";
import { ModuleDataBoundary } from "./module-data-boundary";
import { spaceDestinations } from "./space-navigation";
import { useLocalDay } from "./use-local-day";
import "@/assets/overview.css";
import "./home-hub.css";

const billTiles = {
  Utilities: [Zap, "sand"],
  "Internet & phone": [Phone, "purple"],
  Entertainment: [Clapperboard, "rose"],
  Software: [Laptop, "sky"],
  Home: [House, "mint"],
  Other: [ReceiptText, "sky"],
} satisfies Record<Category, [typeof Zap, string]>;

function Bills({ subscriptions, day }: { subscriptions: SubscriptionsData; day: number }) {
  const today = format(day, "yyyy-MM-dd");
  const bills = upcomingSchedules(subscriptions, today).slice(0, 4);
  return (
    <section className="panel soon">
      <div className="panel-head">
        <h2>Удахгүй төлөх</h2>
        <Link className="more" to="/$module" params={{ module: "subscriptions" }}>
          Бүгд <ArrowRight size={17} />
        </Link>
      </div>
      <div className="row-list">
        {bills.map((bill) => {
          const due = daysUntil(bill.nextDue, today);
          const amount = billAmount(bill);
          const [Icon, tone] = billTiles[bill.category] ?? billTiles.Other;
          return (
            <Link className="list-row" to="/$module" params={{ module: "subscriptions" }} key={bill.id}>
              <span className={"tile " + tone}>
                <Icon size={20} />
              </span>
              <span className="row-copy">
                <b>{bill.name}</b>
                <small className={due < 0 ? "danger" : undefined}>
                  {bill.nextDue}
                  {due < 0 ? " · Хэтэрсэн" : due === 0 ? " · Өнөөдөр" : due === 1 ? " · Маргааш" : ""}
                </small>
              </span>
              <b>
                {Number.isFinite(amount)
                  ? formatMoney(amount, "MNT", { precise: true })
                  : formatMoney(billOriginalAmount(bill), bill.currency, { precise: true })}
              </b>
            </Link>
          );
        })}
        {!bills.length && <p className="empty">Хүлээгдэж буй төлбөр алга.</p>}
      </div>
    </section>
  );
}

export function HomeHub() {
  const day = useLocalDay();
  const raw = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(raw);
  return (
    <div className="v2-home">
      <SavingsReminders />
      <section aria-label="Өдрийн тойм" className="life-overview dashboard">
        <ModuleDataBoundary module="spend" compact>
          {day !== null && <FinanceOverview day={day} subscriptions={data} />}
        </ModuleDataBoundary>
        <div className="home-bills">
          <ModuleDataBoundary module="subscriptions" compact>
            {day === null || isLoading ? (
              <DataLoading label="Төлбөрийн тооцоо…" compact />
            ) : (
              <Bills day={day} subscriptions={data} />
            )}
          </ModuleDataBoundary>
        </div>
        <div className="personal-overview">
          <ModuleDataBoundary module="notes" compact>
            <NotesWidget />
          </ModuleDataBoundary>
          <ModuleDataBoundary module="fasting" compact>
            <FastingWidget />
          </ModuleDataBoundary>
        </div>
      </section>
      <div className="home-extras">
        {(
          [
            ["savings", "Хадгаламж", SavingsWidget],
            ["loans", "Зээл", LoanWidget],
            ["movies", "Үзэх жагсаалт", MoviesWidget],
          ] as const
        ).map(([id, label, Widget]) => (
          <section className="life-surface" key={id}>
            <Link to="/$module" params={{ module: id }}>
              {label}
              <ArrowRight size={18} />
            </Link>
            <ModuleDataBoundary module={id === "loans" ? "spend" : id} compact>
              <Widget />
            </ModuleDataBoundary>
          </section>
        ))}
      </div>
      <section className="home-spaces" aria-labelledby="home-spaces-title">
        <div className="home-spaces-head">
          <h2 id="home-spaces-title">Бүх орон зай</h2>
          <p>Өдөр тутмын бүх хэсэг нэг дороос</p>
        </div>
        <div className="home-spaces-grid">
          {spaceDestinations.map((item) => (
            <Link key={item.id} to="/$module" params={{ module: item.id }} className="home-space">
              <span className="home-space-icon">
                <item.icon size={18} aria-hidden="true" />
              </span>
              <span className="home-space-copy">
                <b>{item.title}</b>
                <small>{item.description}</small>
              </span>
              <ArrowRight className="home-space-arrow" size={15} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
