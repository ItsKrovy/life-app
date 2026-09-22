import { ModuleDataBoundary } from "./module-data-boundary";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { ArrowUpRight, ArrowRight, Sparkles, Plus } from "lucide-react";
import { listModules } from "@/modules/registry";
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
          <p className="v2-page-description">
            A little clarity. A little progress. More room for life.
          </p>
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
      <section className="v2-home-hero">
        <div>
          <p className="v2-eyebrow">LESS NOISE. MORE LIVING.</p>
          <h2>
            Good days start
            <br />
            with a little <em>balance.</em>
          </h2>
          <p>
            Keep your everyday in view.
            <br />
            Give your future something to grow on.
          </p>
          <Link to="/$module" params={{ module: "spend" }}>
            Let’s check in <ArrowRight size={18} />
          </Link>
        </div>
        <div className="v2-growth-art" aria-hidden="true">
          <div className="v2-art-orbit one" />
          <div className="v2-art-orbit two" />
          <span className="v2-art-spark">✳</span>
          <div className="v2-art-pot" />
          <div className="v2-art-stem" />
          <div className="v2-art-leaf left" />
          <div className="v2-art-leaf right" />
          <div className="v2-art-caption">
            <Sparkles size={14} /> A little better, every day.
          </div>
        </div>
      </section>
      <SavingsReminders />
      <div className="v2-section-title">
        <div>
          <p className="v2-eyebrow">EVERYTHING IN ITS PLACE</p>
          <h2>Your everyday essentials</h2>
        </div>
        <span>Three ways to look after you</span>
      </div>
      <section className="v2-module-grid">
        {listModules().map((mod, index) => {
          const Icon = mod.icon;
          const Widget = mod.Widget;
          return (
            <Link
              key={mod.id}
              to="/$module"
              params={{ module: mod.id }}
              className={`v2-module-card module-${mod.id}`}
            >
              <div className="v2-module-top">
                <span className="v2-module-icon">
                  <Icon size={23} />
                </span>
                <span>0{index + 1}</span>
                <ArrowUpRight size={19} />
              </div>
              <h3>{mod.title}</h3>
              <p>{mod.description}</p>
              <div className="v2-widget">{Widget && <ModuleDataBoundary module={mod.id} compact><Widget /></ModuleDataBoundary>}</div>
              <div className="v2-module-bottom">
                {mod.id === "spend"
                  ? "Make room for today"
                  : mod.id === "savings"
                    ? "Build your tomorrow"
                    : "Stay one step ahead"}
                <ArrowRight size={16} />
              </div>
            </Link>
          );
        })}
      </section>
    </div>
  );
}
