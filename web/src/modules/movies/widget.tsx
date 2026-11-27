import { useSyncExternalStore } from "react";
import { movieStore } from "./lib/store";
export function MoviesWidget() {
  const data = useSyncExternalStore(movieStore.subscribe, movieStore.get, movieStore.getServer);
  const current = data.items.find(i => i.status === "watching") ?? data.items.find(i => i.status === "planning");
  return <div className="space-y-2"><p className="font-medium">{current?.title ?? "Таны дараагийн түүх эндээс эхэлнэ"}</p><p className="text-sm text-muted-foreground">{data.items.filter(i => i.status === "planning").length} төлөвлөсөн · {data.items.filter(i => i.status === "watching").length} харагдаж байна</p></div>;
}
