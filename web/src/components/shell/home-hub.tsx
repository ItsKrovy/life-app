import { Link } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { mn } from "date-fns/locale/mn";
import { Plus, ArrowUpRight, NotebookPen, Clapperboard } from "lucide-react";
import { AddExpenseDialog } from "@/modules/spend/components/AddExpenseDialog";
import { ModuleDataBoundary } from "./module-data-boundary";
import { FastingWidget } from "@/modules/fasting/widget";
import { NotesWidget } from "@/modules/notes/widget";
import { MoviesWidget } from "@/modules/movies/widget";
import { KoreanWidget } from "@/modules/korean/widget";
import { FinanceCard } from "@/modules/finance/widget";
import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";
import { Button } from "@/components/ui/button";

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
      ? "Тавтай морил."
      : now.getHours() < 12
        ? "Өглөөний мэнд."
        : now.getHours() < 18
          ? "Өдрийн мэнд."
          : "Оройн мэнд.";
  return (
    <div>
      <p className="v2-eyebrow">
        {now ? `${format(now, "M-'р' 'сарын' d, EEEE 'гараг'", { locale: mn })} · ` : ""}ӨДРИЙН ЭХЛЭЛ
      </p>
      <h1>{hello}</h1>
      <p className="home-subtitle">Өнөөдрийн бүртгэл, төлөвлөгөөгөө нэг дороос хараарай.</p>
    </div>
  );
}

export function HomeHub() {
  const [expenseOpen, setExpenseOpen] = useState(false);
  return (
    <div className="v2-home">
      <header className="life-page-header">
        <HomeGreeting />
        <Button type="button" size="lg" onClick={() => setExpenseOpen(true)}><Plus size={17} />Зарлага нэмэх</Button>
      </header>
      <SavingsReminders />
      <div className="v2-section-title">
        <div>
          <p className="v2-eyebrow">ӨДРИЙН ТОЙМ</p>
          <h2>Таны өдрийн төлөв</h2>
        </div>
        <span>Санхүү, цаг хугацаа, хувийн тэмдэглэл.</span>
      </div>
      <section className="home-dashboard" aria-label="Өдрийн тойм">
        <FinanceCard />
        <article className="home-personal-card"><ModuleDataBoundary module="fasting" compact><FastingWidget /></ModuleDataBoundary><Link to="/$module" params={{ module: "fasting" }} className="home-card-footer">Өдрийн хэмнэл<ArrowUpRight size={15} /></Link></article>
        <article className="home-personal-card"><ModuleDataBoundary module="korean" compact><KoreanWidget /></ModuleDataBoundary></article>
        {([{ id: "movies", title: "Үзэх жагсаалт", description: "Үзэхээр хадгалсан кино, цуврал", icon: Clapperboard, Widget: MoviesWidget }, { id: "notes", title: "Тэмдэглэл, бодлууд", description: "Тэмдэглэл, хийх ажлын жагсаалт", icon: NotebookPen, Widget: NotesWidget }]).map(({ id, title, description, icon: Icon, Widget }) => <article className="home-personal-card" key={id}>
          <header><span><Icon size={19} /></span><Link to="/$module" params={{ module: id }} aria-label={`Нээх ${title}`}><ArrowUpRight size={17} /></Link></header>
          <div><h3>{title}</h3><p className="home-card-description">{description}</p></div>
          <div className="home-widget-content"><ModuleDataBoundary module={id} compact><Widget /></ModuleDataBoundary></div>
          <Link to="/$module" params={{ module: id }} className="home-card-footer">{id === "movies" ? "Үзэх жагсаалт руу очих" : "Тэмдэглэлээ нээх"}<ArrowUpRight size={15} /></Link>
        </article>)}
      </section>
      {expenseOpen && <ModuleDataBoundary module="spend"><AddExpenseDialog open={expenseOpen} onOpenChange={setExpenseOpen} /></ModuleDataBoundary>}
    </div>
  );
}
