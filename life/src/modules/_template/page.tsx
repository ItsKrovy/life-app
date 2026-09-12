"use client";

import { useSyncExternalStore } from "react";
import type { ModulePageProps } from "@/modules/types";
import { templateStore } from "./lib/store";

export function TemplatePage({}: ModulePageProps) {
  const data = useSyncExternalStore(
    templateStore.subscribe,
    templateStore.get,
    templateStore.getServer
  );

  return (
    <div className="space-y-4">
      <header>
        <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
          Template
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">New module</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Replace this page. Persist with <code>templateStore.set</code>.
        </p>
      </header>
      <p className="text-sm text-zinc-400">
        {data.items.length} item{data.items.length === 1 ? "" : "s"} in the
        local document.
      </p>
    </div>
  );
}
