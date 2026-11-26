import { useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, NotebookPen, Plus } from "lucide-react";
import { DataBoundary } from "@/components/ui/data-loading";
import { Switch } from "@/components/ui/switch";
import type { ModulePageProps } from "@/modules/types";
import { NoteEditor } from "./components/note-editor";
import { NoteList } from "./components/note-list";
import { notesStore } from "./lib/store";

export function NotesPage({ segments }: ModulePageProps) {
  const data = useSyncExternalStore(
    notesStore.subscribe,
    notesStore.get,
    notesStore.getServer,
  );
  const storage = useSyncExternalStore(
    notesStore.subscribeStorage,
    notesStore.getStorage,
    notesStore.getServerStorage,
  );
  const navigate = useNavigate();
  const noteId = segments[0];
  const selected = data.notes.find((note) => note.id === noteId);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const cloudSyncEnabled = storage.cloudSyncEnabled === true;
  const locked = storage.status === "conflict";
  const canCreate = !locked && storage.status !== "boot";

  function addNote() {
    const id = crypto.randomUUID();
    const next = notesStore.set((current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      notes: [
        { id, title: "", body: "", currency: "MNT", items: [] },
        ...current.notes,
      ],
    }));
    if (next.notes.some((note) => note.id === id)) {
      void navigate({ to: "/$module/$", params: { module: "notes", _splat: id } });
    }
  }

  function changeCloudSync(enabled: boolean) {
    setSettingsError(null);
    void notesStore.setCloudSyncEnabled(enabled).catch((error: Error) => setSettingsError(error.message));
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="life-page-header">
        {noteId ? (
          <>
            <Link
              to="/$module"
              params={{ module: "notes" }}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-4"
            >
              <ArrowLeft size={18} aria-hidden="true" />
              Back to notes
            </Link>
            <h1 className="sr-only">{selected?.title.trim() || "Untitled note"}</h1>
          </>
        ) : (
          <>
            <div>
              <p className="v2-eyebrow">A LITTLE SPACE TO THINK</p>
              <h1 className="text-3xl font-semibold tracking-tight">Notes</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Open a note to edit. Keep your priorities at the top.
              </p>
            </div>
            <button className="v2-primary-button" disabled={!canCreate} onClick={addNote}>
              <Plus size={17} aria-hidden="true" />
              New note
            </button>
          </>
        )}
      </header>
      <DataBoundary source={notesStore} label="Loading notes…" layout={noteId ? "editor" : "list"}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-3">
            <Switch
              id="notes-cloud-sync"
              checked={cloudSyncEnabled}
              onCheckedChange={changeCloudSync}
              aria-describedby="notes-cloud-sync-help"
            />
            <label htmlFor="notes-cloud-sync" className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-foreground">
              Cloud sync
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-x-3">
            <span role="status">
              {storage.status === "synced"
                ? "All notes synced"
                : storage.status === "syncing" || storage.status === "loading"
                  ? "Syncing notes…"
                  : locked
                    ? "Choose which copy to keep before editing."
                    : storage.error || storage.status === "not-configured"
                      ? "Saved on this device · sync unavailable."
                      : "Changes save on this device."}
            </span>
            {cloudSyncEnabled && (
              <button
                type="button"
                className="min-h-10 underline underline-offset-4"
                onClick={() => void notesStore.refresh()}
              >
                Retry sync
              </button>
            )}
          </div>
          <p id="notes-cloud-sync-help" className={cloudSyncEnabled ? "sr-only" : "basis-full"}>
            Turn on to access your cloud notes and sync across devices.
          </p>
        </div>
        {settingsError && <p role="alert" className="text-sm text-destructive">{settingsError}</p>}
        {storage.localSaveError && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t save your last change. Check your browser storage and try again.
          </p>
        )}
        {noteId ? (
          selected ? (
            <NoteEditor
              key={selected.id}
              note={selected}
              locked={locked}
              onDelete={() => void navigate({
                to: "/$module",
                params: { module: "notes" },
                replace: true,
              })}
            />
          ) : (
            <section className="life-surface p-8 text-center">
              <h2 className="text-lg font-semibold">This note is no longer here.</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Go back to your notes to pick another one.
              </p>
            </section>
          )
        ) : data.notes.length === 0 ? (
          <section className="life-surface flex flex-col items-center gap-3 px-6 py-14 text-center">
            <NotebookPen className="text-amber-500" size={32} aria-hidden="true" />
            <h2 className="text-xl font-semibold">Get it out of your head.</h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              Write a note or make a checklist. Give each thought its own space.
            </p>
            <button className="v2-primary-button mt-2" disabled={!canCreate} onClick={addNote}>
              <Plus size={17} aria-hidden="true" />
              Write your first note
            </button>
          </section>
        ) : (
          <NoteList notes={data.notes} locked={locked} />
        )}
      </DataBoundary>
    </div>
  );
}
