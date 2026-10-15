import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import { NotesWidget } from "@/modules/notes/widget";
import { MoviesWidget } from "@/modules/movies/widget";
import { KoreanWidget } from "@/modules/korean/widget";
import { FinanceCard } from "@/modules/finance/widget";
import { SalaryEstimateCard } from "@/modules/finance/salary-estimate";
import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";

export function HomeHub() {
  const now = new Date();
  const hello =
    now.getHours() < 12
      ? "Good morning."
      : now.getHours() < 18
        ? "Good afternoon."
        : "Good evening.";
  return (
    <div className="v2-home">
      <header className="life-page-header">
        <div>
          <p className="v2-eyebrow">
            {format(now, "EEEE, MMMM d")} · YOUR DAILY RESET
          </p>
          <h1>{hello}</h1>
        </div>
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
        <SalaryEstimateCard />
        <KoreanWidget />
        <Link to="/$module" params={{ module: "movies" }} className="life-surface p-6 space-y-3"><h3 className="text-lg font-semibold">Movie Tracking</h3><MoviesWidget /></Link>
        <Link to="/$module" params={{ module: "notes" }} className="life-surface p-6 space-y-3"><h3 className="text-lg font-semibold">Notes</h3><NotesWidget /></Link>
      </section>
    </div>
  );
}
