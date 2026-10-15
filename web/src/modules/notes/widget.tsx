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
    <DataBoundary source={notesStore} label="Loading notes…" compact>
      <p className="text-sm text-muted-foreground">
        {data.notes.length === 0
          ? "Plans, little lists, or just a thought. Jot it down."
          : `${data.notes.length} ${data.notes.length === 1 ? "note" : "notes"} · ${open} unchecked ${open === 1 ? "item" : "items"}`}
      </p>
    </DataBoundary>
  );
}
