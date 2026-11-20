import { Link, useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";
import { canCreateNote, createNote, notesStore } from "@/modules/notes/lib/store";
import { format } from "date-fns";
import { ArrowRight, ArrowUpRight, NotebookPen, Plus } from "lucide-react";
import { AddExpenseDialog } from "@/modules/spend/components/AddExpenseDialog";
import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";
import { WeatherIndicator } from "@/modules/status/weather";
import { WEATHER_LOCATION } from "@/modules/status/lib/weather";
import { ModuleDataBoundary } from "./module-data-boundary";
import { BillsAttention, CinemaRow, FastingRow, LiveDayline, SpendingRoom } from "./daybook-overview";

// The server cannot know the browser's clock or timezone. Use the same neutral
// text for SSR and hydration, then subscribe to the browser's local minute.
const getServerMinute = () => null;
const getLocalMinute = () => Math.floor(Date.now() / 60_000);
const subscribeLocalMinute = (listener: () => void) => {
  const timer = window.setInterval(listener, 30_000);
  window.addEventListener("focus", listener);
  window.addEventListener("pageshow", listener);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", listener);
    window.removeEventListener("pageshow", listener);
  };
};

export function HomeHub() {
  const minute = useSyncExternalStore(subscribeLocalMinute, getLocalMinute, getServerMinute);
  const now = minute === null ? null : new Date(minute * 60_000);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const notesStorage = useSyncExternalStore(notesStore.subscribeStorage, notesStore.getStorage, notesStore.getServerStorage);
  const navigate = useNavigate();
  function writeNote() {
    const id = createNote();
    if (id) void navigate({ to: "/$module/$", params: { module: "notes", _splat: id } });
  }

  return (
    <div className="daybook-home">
      <header className="today-title">
        <div>
          <p className="daybook-eyebrow"><span>01</span><i /> The Daybook</p>
          <h1>Today<em>.</em></h1>
          <p className="daybook-date">{now ? <time dateTime={format(now, "yyyy-MM-dd")}>{format(now, "EEEE, d MMMM yyyy")}</time> : "Your daily briefing"}</p>
        </div>
        <div className="weather-stamp"><b>{WEATHER_LOCATION}</b><WeatherIndicator /></div>
      </header>
      <LiveDayline now={now} />
      <div className="brief-grid">
        <section aria-labelledby="spending-room">
          <div className="section-top"><h2 id="spending-room">Spending room</h2><Link to="/$module" params={{ module: "finance" }} className="daybook-text-link">Open Money<ArrowRight size={15} aria-hidden="true" /></Link></div>
          <ModuleDataBoundary module="spend" compact><ModuleDataBoundary module="subscriptions" compact><SpendingRoom now={now} /></ModuleDataBoundary></ModuleDataBoundary>
        </section>
        <section aria-label="Needs attention"><ModuleDataBoundary module="subscriptions" compact><BillsAttention now={now} /></ModuleDataBoundary></section>
        <section aria-labelledby="tracking">
          <div className="section-top"><h2 id="tracking">In progress</h2><span className="daybook-eyebrow">Tracking</span></div>
          <div className="attention-list">
            <ModuleDataBoundary module="fasting" compact><FastingRow now={now} /></ModuleDataBoundary>
            <ModuleDataBoundary module="movies" compact><CinemaRow /></ModuleDataBoundary>
          </div>
        </section>
        <section aria-labelledby="quick-capture">
          <div className="section-top"><h2 id="quick-capture">Quick capture</h2></div>
          <div className="attention-list">
            <button className="capture-row" type="button" onClick={() => setExpenseOpen(true)}><Plus size={17} aria-hidden="true" /><span>Add expense</span><ArrowUpRight size={15} aria-hidden="true" /></button>
            <button className="capture-row" type="button" disabled={!canCreateNote(notesStorage.status)} onClick={writeNote}><NotebookPen size={17} aria-hidden="true" /><span>Write a note</span><ArrowUpRight size={15} aria-hidden="true" /></button>
          </div>
        </section>
      </div>
      <SavingsReminders />
      {expenseOpen && <ModuleDataBoundary module="spend"><AddExpenseDialog open={expenseOpen} onOpenChange={setExpenseOpen} /></ModuleDataBoundary>}
    </div>
  );
}
