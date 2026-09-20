import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { ArrowUpRight } from "lucide-react";
import { listModules } from "@/modules/registry";

export function HomeHub() {
  const modules = listModules();
  const now = new Date();
  const hour = now.getHours();
  const hello =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-6">
      <header className="life-page-header">
        <div>
          <p className="life-eyebrow">{format(now, "EEEE, MMMM d")}</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            {hello}
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Everything important, in one calm place.
          </p>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        {modules.map((mod) => {
          const Icon = mod.icon;
          const Widget = mod.Widget;
          return (
            <Link
              key={mod.id}
              to="/$module"
              params={{ module: mod.id }}
              className="group life-accent-surface p-5 transition-all hover:border-violet-400/50 hover:bg-violet-500/10"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/25 bg-violet-500/10 text-violet-300">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-zinc-100">
                      {mod.title}
                    </p>
                    <p className="text-xs text-zinc-500">{mod.description}</p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 text-zinc-600 transition-colors group-hover:text-violet-300" />
              </div>
              {Widget ? <Widget /> : null}
            </Link>
          );
        })}
      </section>
    </div>
  );
}
