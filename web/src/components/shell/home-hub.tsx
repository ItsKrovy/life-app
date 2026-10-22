import { Link } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import { FastingWidget } from "@/modules/fasting/widget";
import { NotesWidget } from "@/modules/notes/widget";
import { MoviesWidget } from "@/modules/movies/widget";
import { KoreanWidget } from "@/modules/korean/widget";
import { FinanceCard } from "@/modules/finance/widget";
import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";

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

function HomeGreeting() {
  const minute = useSyncExternalStore(
    subscribeLocalMinute,
    getLocalMinute,
    getServerMinute,
  );
  const now = minute === null ? null : new Date(minute * 60_000);
  const hello =
    now === null
      ? "Welcome back."
      : now.getHours() < 12
        ? "Good morning."
        : now.getHours() < 18
          ? "Good afternoon."
          : "Good evening.";
  return (
    <div>
      <p className="v2-eyebrow">
        {now ? `${format(now, "EEEE, MMMM d")} · ` : ""}YOUR DAILY RESET
      </p>
      <h1>{hello}</h1>
    </div>
  );
}

export function HomeHub() {
  return (
    <div className="v2-home">
      <header className="life-page-header">
        <HomeGreeting />
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "expenses" }}
          className="v2-primary-button"
        >
          <Plus size={17} />
          Add expense
        </Link>
      </header>
      <SavingsReminders />
      <div className="v2-section-title">
        <div>
          <p className="v2-eyebrow">EVERYTHING IN ITS PLACE</p>
          <h2>Your everyday essentials</h2>
        </div>
        <span>Your money, together</span>
      </div>
      <section className="v2-module-grid finance-home-grid">
        <FinanceCard />
        <Link to="/$module" params={{ module: "fasting" }} className="life-surface p-6"><FastingWidget /></Link>
        <KoreanWidget />
        <Link to="/$module" params={{ module: "movies" }} className="life-surface p-6 space-y-3"><h3 className="text-lg font-semibold">Movie Tracking</h3><MoviesWidget /></Link>
        <Link to="/$module" params={{ module: "notes" }} className="life-surface p-6 space-y-3"><h3 className="text-lg font-semibold">Notes</h3><NotesWidget /></Link>
      </section>
    </div>
  );
}
