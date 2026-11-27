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
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Шүлэг
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Шинэ модуль</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Энэ хуудсыг соль. Дахин үргэлжлүүлээрэй <code>загварStore.set</code>.
        </p>
      </header>
      <p className="text-sm text-muted-foreground">
        {data.items.length} зүйл{data.items.length === 1 ? "" : "s"} орон нутгийн баримтад.
      </p>
    </div>
  );
}
