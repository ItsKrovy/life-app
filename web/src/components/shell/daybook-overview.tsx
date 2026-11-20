import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { addDays, format, isSameDay } from "date-fns";
import { ArrowRight, ArrowUpRight, Clapperboard, Clock3, ReceiptText, Wallet } from "lucide-react";
import { Dayline } from "../../../daybook/dayline";
import { ProgressStrip } from "../../../daybook/primitives";
import { fastingStore } from "@/modules/fasting/lib/store";
import { activeSession, durationLabel, timing } from "@/modules/fasting/lib/types";
import { movieStore } from "@/modules/movies/lib/store";
import { survivalWithBillHold } from "@/modules/spend/lib/bill-hold";
import { formatMoney } from "@/modules/spend/lib/format";
import { totalOnDate } from "@/modules/spend/lib/stats";
import { spendStore } from "@/modules/spend/lib/store";
import { DEFAULT_PAYDAY, isTrackingEnabled } from "@/modules/spend/types";
import { billAmount, daysUntil, estimateLabel, todayKey, unpaidSchedules } from "@/modules/subscriptions/lib/calc";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { DataLoading } from "@/components/ui/data-loading";

const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
const zoneFormat = new Intl.DateTimeFormat("en", { hour: "numeric", timeZoneName: "short" });

function useActiveFast() {
  return activeSession(useSyncExternalStore(fastingStore.subscribe, fastingStore.get, fastingStore.getServer));
}

export function LiveDayline({ now }: { now: Date | null }) {
  const fast = useActiveFast();
  const target = now && fast ? timing(fast, now.getTime()).plannedEnd : null;
  const end = target === null ? null : new Date(target);
  const events = now && end && isSameDay(now, end)
    ? [{ minute: minuteOfDay(end), label: "fasting-target", title: "Fasting target" }]
    : [];
  const zone = now && zoneFormat.formatToParts(now).find(part => part.type === "timeZoneName")?.value;
  return <Dayline minute={now ? minuteOfDay(now) : null} events={events} timezone={zone ? `Local time · ${zone}` : "Local time"} />;
}

function useBillEstimates() {
  const bills = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  return useEstimates(bills);
}

export function SpendingRoom({ now }: { now: Date | null }) {
  const spend = useSyncExternalStore(spendStore.subscribe, spendStore.get, spendStore.getServer);
  const { data: bills, isLoading } = useBillEstimates();
  if (!now || (isLoading && bills.bills.some(bill => !bill.paused && bill.essential))) {
    return <DataLoading label="Calculating today’s spending room…" compact />;
  }
  const currency = spend.settings.currency ?? "MNT";
  const money = (amount: number) => formatMoney(amount, currency);
  const cycle = survivalWithBillHold(spend.revenue ?? { payday: DEFAULT_PAYDAY, entries: [] }, spend.expenses, now, bills);
  const spent = totalOnDate(spend.expenses, now);
  const tracking = isTrackingEnabled(spend.settings);
  const active = cycle.status === "active";
  const progress = active ? (cycle.cycleDays - cycle.daysLeft + 1) / cycle.cycleDays : 0;
  return <div className="spending-instrument">
    <div className="instrument-top"><span><Wallet size={16} aria-hidden="true" />{active ? cycle.dailySurvival < 0 ? "Daily shortfall" : "Available per day" : "Spent today"}</span><time dateTime={todayKey(now)}>{format(now, "dd MMM")}</time></div>
    <p className="spending-amount">{money(active ? Math.abs(cycle.dailySurvival) : spent)}</p>
    <p className="instrument-caption">{active ? `${money(spent)} spent today` : "Set up a spending cycle in Money to see your daily allowance."}{!tracking && " · Tracking is paused"}</p>
    {active && <><ProgressStrip value={Math.min(100, Math.max(0, progress * 100))} /><div className="instrument-bottom"><span><b>{money(cycle.remaining)}</b> remaining in this cycle</span><span>{cycle.daysLeft} {cycle.daysLeft === 1 ? "day" : "days"} left</span></div></>}
  </div>;
}

export function BillsAttention({ now }: { now: Date | null }) {
  const { data } = useBillEstimates();
  if (!now) return <DataLoading label="Checking bill due dates…" compact />;
  const today = todayKey(now);
  const tomorrow = todayKey(addDays(now, 1));
  const upcoming = unpaidSchedules(data).filter(bill => bill.nextDue <= tomorrow);
  return <>
    <div className="section-top"><h2 id="attention">Needs attention</h2><span className="section-count" aria-label={`${upcoming.length} bills due`}>{String(upcoming.length).padStart(2, "0")}</span></div>
    <div className="attention-list">
      {upcoming.length ? upcoming.slice(0, 3).map(bill => {
        const due = daysUntil(bill.nextDue, today);
        return <Link to="/$module" params={{ module: "subscriptions" }} className="attention-row" key={bill.id}>
          <span className="attention-icon" data-urgent={due <= 0}><ReceiptText size={17} aria-hidden="true" /></span>
          <span className="attention-title"><b>{bill.name}</b><small>{due < 0 ? "Overdue" : due === 0 ? "Due today" : "Due tomorrow"}</small></span>
          <span className="attention-amount">{estimateLabel(billAmount(bill))}</span><ArrowUpRight size={15} aria-hidden="true" />
        </Link>;
      }) : <p className="attention-empty">No overdue bills or payments due by tomorrow.</p>}
    </div>
    <Link to="/$module" params={{ module: "subscriptions" }} className="daybook-text-link attention-footer">{upcoming.length > 3 ? `View all ${upcoming.length} due bills` : "View all bills"}<ArrowRight size={15} aria-hidden="true" /></Link>
  </>;
}

export function FastingRow({ now }: { now: Date | null }) {
  const fast = useActiveFast();
  const state = now && fast ? timing(fast, now.getTime()) : null;
  return <Link to="/$module" params={{ module: "fasting" }} className="tracking-row">
    <span className="attention-icon"><Clock3 size={21} aria-hidden="true" /></span>
    <span className="attention-title"><b>{fast ? "Fasting window" : "No active fast"}</b><small>{state?.goalReached ? "Target reached" : fast?.plannedDurationSeconds ? `${durationLabel(fast.plannedDurationSeconds)} goal` : fast ? "Open-ended session" : "Open your fasting tracker"}</small></span>
    {state && <span className="tracking-time">{durationLabel(state.elapsed)}</span>}<ArrowRight size={16} aria-hidden="true" />
  </Link>;
}

export function CinemaRow() {
  const { items } = useSyncExternalStore(movieStore.subscribe, movieStore.get, movieStore.getServer);
  const current = items.find(item => item.status === "watching") ?? items.find(item => item.status === "planning");
  return <Link to="/$module" params={{ module: "movies" }} className="tracking-row">
    <span className="attention-icon"><Clapperboard size={20} aria-hidden="true" /></span>
    <span className="attention-title"><b>{current?.title ?? "Your watchlist"}</b><small>{current?.status === "watching" ? "Watching now" : current ? "Next in your watchlist" : "Open Cinema"}</small></span>
    <ArrowRight size={16} aria-hidden="true" />
  </Link>;
}
