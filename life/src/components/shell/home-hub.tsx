import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { ArrowUpRight } from "lucide-react";
import { listModules } from "@/modules/registry";
import { cn } from "@/lib/utils";

const accentRing: Record<string, string> = {
  emerald: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
  sky: "border-sky-500/25 bg-sky-500/10 text-sky-300",
  amber: "border-amber-500/25 bg-amber-500/10 text-amber-300",
  violet: "border-violet-500/25 bg-violet-500/10 text-violet-300",
  rose: "border-rose-500/25 bg-rose-500/10 text-rose-300",
  teal: "border-teal-500/25 bg-teal-500/10 text-teal-300",
};

export function HomeHub() {
  const modules = listModules();
  const now = new Date();
  const hour = now.getHours();
  const hello =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
          {format(now, "EEEE, MMMM d")}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          {hello}
        </h1>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        {modules.map((mod) => {
          const Icon = mod.icon;
          const Widget = mod.Widget;
          return (
            <Link
              key={mod.id}
              to="/$module"
              params={{ module: mod.id }}
              className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-xl border",
                      accentRing[mod.accent] ?? accentRing.emerald,
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-zinc-100">
                      {mod.title}
                    </p>
                    <p className="text-xs text-zinc-500">{mod.description}</p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 text-zinc-600 transition-colors group-hover:text-zinc-300" />
              </div>
              {Widget ? <Widget /> : null}
            </Link>
          );
        })}
      </section>
    </div>
  );
}
