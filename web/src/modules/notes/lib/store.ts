import { createModuleStore } from "@/lib/module-store";
import { createDefaultNotesData, moveNoteBefore, normalizeNotesData, type Note } from "./types";

export const notesStore = createModuleStore({
  id: "notes",
  title: "Тэмдэглэл",
  blobPath: "notes/data.json",
  localKey: "life:notes-v1",
  cloudSyncOptIn: true,
  defaultValue: createDefaultNotesData,
  normalize: normalizeNotesData,
  getUpdatedAt: (data) => data.updatedAt,
});

export function updateNote(id: string, update: (note: Note) => Note) {
  notesStore.set((data) => ({
    ...data,
    updatedAt: new Date().toISOString(),
    notes: data.notes.map((note) => (note.id === id ? update(note) : note)),
  }));
  return !notesStore.getStorage().localSaveError;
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
