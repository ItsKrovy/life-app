"use client";

import { useSyncExternalStore } from "react";
import { templateStore } from "./lib/store";

export function TemplateWidget() {
  const data = useSyncExternalStore(
    templateStore.subscribe,
    templateStore.get,
    templateStore.getServer
  );
  return (
    <p className="text-sm text-muted-foreground">
      {data.items.length} хадгалагдсан зүйл{data.items.length === 1 ? "" : "s"}
    </p>
  );
}
