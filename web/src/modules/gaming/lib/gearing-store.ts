import { gamingStore } from "./store";
import { type GearCheckpoint, type GearItem, type GearNote } from "./types";

function updateGear(change: (items: GearItem[]) => GearItem[]) {
  gamingStore.set(data => {
    const previous = data.gear ?? [];
    const gear = change(previous);
    return gear === previous ? data : { ...data, updatedAt: new Date().toISOString(), gear };
  });
}

export function addGear(name: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a gear name.";
  if ((gamingStore.get().gear ?? []).some(item => item.name.toLowerCase() === trimmed.toLowerCase())) {
    return "This gear is already in your list.";
  }
  updateGear(items => [...items, {
    id: crypto.randomUUID(), name: trimmed, note: "", blueprintsDone: false, forgedDone: false, completedAt: null,
  }]);
}

export function setGearCheckpoint(id: string, checkpoint: GearCheckpoint, done: boolean) {
  updateGear(items => {
    if (!items.some(item => item.id === id && item[checkpoint] !== done)) return items;
    return items.map(item => {
      if (item.id !== id) return item;
      const updated = { ...item, [checkpoint]: done };
      return { ...updated, completedAt: updated.blueprintsDone && updated.forgedDone ? item.completedAt ?? Date.now() : null };
    });
  });
}

export function setGearNote(id: string, note: string) {
  updateGear(items => items.some(item => item.id === id && item.note !== note)
    ? items.map(item => item.id === id ? { ...item, note } : item) : items);
}

export function removeGear(id: string) {
  updateGear(items => items.some(item => item.id === id) ? items.filter(item => item.id !== id) : items);
}

function updateNotes(change: (notes: GearNote[]) => GearNote[]) {
  gamingStore.set(data => {
    const previous = data.gearNotes ?? [];
    const gearNotes = change(previous);
    return gearNotes === previous ? data : { ...data, updatedAt: new Date().toISOString(), gearNotes };
  });
}

export function addGearReminder(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return "Enter a gear reminder.";
  updateNotes(notes => [...notes, { id: crypto.randomUUID(), text: trimmed }]);
}

export function setGearReminder(id: string, text: string) {
  updateNotes(notes => notes.some(note => note.id === id && note.text !== text)
    ? notes.map(note => note.id === id ? { ...note, text } : note) : notes);
}

export function removeGearReminder(id: string) {
  updateNotes(notes => notes.some(note => note.id === id) ? notes.filter(note => note.id !== id) : notes);
}
