import { useSyncExternalStore } from "react";
import { movieStore } from "./lib/store";
export function MoviesWidget() {
  const data = useSyncExternalStore(movieStore.subscribe, movieStore.get, movieStore.getServer);
  const current = data.items.find(i => i.status === "watching") ?? data.items.find(i => i.status === "planning");
  return <div className="space-y-2"><p className="font-medium">{current?.title ?? "Your next story starts here"}</p><p className="text-sm text-muted-foreground">{data.items.filter(i => i.status === "planning").length} planned · {data.items.filter(i => i.status === "watching").length} watching</p></div>;
}
