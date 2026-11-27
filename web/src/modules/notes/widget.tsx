import { useSyncExternalStore } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { notesStore } from "./lib/store";

export function NotesWidget() {
  const data = useSyncExternalStore(
    notesStore.subscribe,
    notesStore.get,
    notesStore.getServer,
  );
  const open = data.notes
    .flatMap((note) => note.items)
    .filter((item) => !item.checked).length;
  return (
    <DataBoundary source={notesStore} label="Санах тэмдэглэл…" compact>
      <p className="text-sm text-muted-foreground">
        {data.notes.length === 0
          ? "Зорилго, жижиг жагсаалт эсвэл зүгээр л бодол. Бичих."
          : `${data.notes.length} ${data.notes.length === 1 ? "тэмдэглэл" : "тэмдэглэл"} · ${open} хяналтгүй ${open === 1 ? "зүйл" : "зүйлүүд"}`}
      </p>
    </DataBoundary>
  );
}
