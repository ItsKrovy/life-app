import { createModuleStore } from "@/lib/module-store";
import { createDefaultNotesData, moveNoteBefore, normalizeNotesData, type Note } from "./types";

export const notesStore = createModuleStore({
  id: "notes",
  title: "Notes",
  blobPath: "notes/data.json",
  localKey: "life:notes-v1",
  defaultValue: createDefaultNotesData,
  normalize: normalizeNotesData,
  getUpdatedAt: (data) => data.updatedAt,
});

export function canCreateNote(status: ReturnType<typeof notesStore.getStorage>["status"]) {
  return status !== "conflict" && status !== "boot" && status !== "loading";
}

export function createNote(): string | null {
  if (!canCreateNote(notesStore.getStorage().status)) return null;
  const id = crypto.randomUUID();
  notesStore.set(current => ({
    ...current,
    updatedAt: new Date().toISOString(),
    notes: [{ id, title: "", body: "", currency: "MNT", items: [] }, ...current.notes],
  }));
  return id;
}

export function updateNote(id: string, update: (note: Note) => Note) {
  notesStore.set((data) => ({
    ...data,
    updatedAt: new Date().toISOString(),
    notes: data.notes.map((note) => (note.id === id ? update(note) : note)),
  }));
}

export function moveNote(id: string, beforeId: string | null) {
  if (notesStore.getStorage().status === "conflict") return;
  notesStore.set((data) => {
    const notes = moveNoteBefore(data.notes, id, beforeId);
    return notes === data.notes ? data : {
      ...data,
      updatedAt: new Date().toISOString(),
      notes,
    };
  });
}
