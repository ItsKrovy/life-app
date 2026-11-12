import { createModuleStore } from "@/lib/module-store";
import { emptyPlanner, normalizePlanner, type Commander } from "./types";

export const gamingStore = createModuleStore({
  id: "gaming",
  title: "Rise of Kingdoms",
  blobPath: "gaming/data.json",
  localKey: "life:gaming-v1",
  defaultValue: emptyPlanner,
  normalize: normalizePlanner,
  getUpdatedAt: data => data.updatedAt,
});

function update(change: (commanders: Commander[]) => Commander[]) {
  gamingStore.set(data => {
    const commanders = change(data.commanders);
    return commanders === data.commanders ? data : { ...data, updatedAt: new Date().toISOString(), commanders };
  });
}

export function addCommander(name: string, start: boolean): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a commander name.";
  const commanders = gamingStore.get().commanders;
  if (commanders.some(c => c.name.toLowerCase() === trimmed.toLowerCase())) return "This commander is already in your planner.";
  if (start && commanders.some(c => c.startedAt !== null && c.maxedAt === null)) return "Finish your active investment first.";
  update(list => [...list, { id: crypto.randomUUID(), name: trimmed, note: "", startedAt: start ? Date.now() : null, maxedAt: null }]);
}

export function startCommander(id: string) {
  update(list => {
    if (list.some(c => c.startedAt !== null && c.maxedAt === null)) return list;
    return list.map(c => c.id === id && c.startedAt === null ? { ...c, startedAt: Date.now() } : c);
  });
}

export function maxCommander(id: string) {
  update(list => list.map(c => c.id === id && c.startedAt !== null && c.maxedAt === null
    ? { ...c, maxedAt: Math.max(c.startedAt, Date.now()) } : c));
}

export function setCommanderNote(id: string, note: string) {
  update(list => list.map(c => c.id === id ? { ...c, note } : c));
}

export function setCommanderStartDate(id: string, startedAt: number): string | undefined {
  if (startedAt < 0 || !Number.isFinite(new Date(startedAt).getTime())) return "Enter a valid start date.";
  const commander = gamingStore.get().commanders.find(c => c.id === id);
  if (!commander || commander.startedAt === null) return "This commander has no investment to edit.";
  if (startedAt > Date.now()) return "Start date cannot be in the future.";
  if (commander.maxedAt !== null && startedAt > commander.maxedAt) return "Start date cannot be after the maxed date.";
  if (commander.startedAt === startedAt) return;
  update(list => list.map(c => c.id === id ? { ...c, startedAt } : c));
}

export function moveCommander(id: string, direction: -1 | 1) {
  update(list => {
    const queue = list.filter(c => c.startedAt === null);
    const index = queue.findIndex(c => c.id === id);
    const neighbor = queue[index + direction];
    if (index < 0 || !neighbor) return list;
    return list.map(c => c.id === id ? neighbor : c.id === neighbor.id ? queue[index] : c);
  });
}

export function removeCommander(id: string) {
  update(list => list.filter(c => c.id !== id || c.maxedAt !== null));
}
