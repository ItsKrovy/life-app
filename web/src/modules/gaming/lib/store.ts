import { createModuleStore } from "@/lib/module-store";
import { emptyPlanner, isActiveCommander, isCommanderPaused, normalizePlanner, type Commander } from "./types";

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
  if (start && commanders.some(isActiveCommander)) return "Pause or finish your active investment first.";
  update(list => [...list, { id: crypto.randomUUID(), name: trimmed, note: "", startedAt: start ? Date.now() : null, maxedAt: null, pauses: [] }]);
}

function pauseInvestment(commander: Commander, now: number): Commander {
  if (!isActiveCommander(commander)) return commander;
  const pausedAt = Math.max(now, commander.startedAt!, ...(commander.pauses ?? []).map(pause => pause.resumedAt ?? pause.pausedAt));
  return { ...commander, pauses: [...(commander.pauses ?? []), { pausedAt, resumedAt: null }] };
}

function activateInvestment(commander: Commander, now: number): Commander {
  if (commander.startedAt === null) return { ...commander, startedAt: now, pauses: [] };
  return { ...commander, pauses: (commander.pauses ?? []).map(pause => pause.resumedAt === null
    ? { ...pause, resumedAt: Math.max(now, pause.pausedAt) } : pause) };
}

export function pauseCommander(id: string) {
  const now = Date.now();
  update(list => {
    if (!list.some(c => c.id === id && isActiveCommander(c))) return list;
    return list.map(c => c.id === id ? pauseInvestment(c, now) : c);
  });
}

export function startCommander(id: string) {
  const now = Date.now();
  update(list => {
    if (list.some(isActiveCommander)) return list;
    const target = list.find(c => c.id === id);
    if (!target || target.maxedAt !== null || (target.startedAt !== null && !isCommanderPaused(target))) return list;
    return list.map(c => c.id === id ? activateInvestment(c, now) : c);
  });
}

export function switchCommander(id: string) {
  const now = Date.now();
  update(list => {
    const target = list.find(c => c.id === id);
    if (!target || target.maxedAt !== null || isActiveCommander(target)) return list;
    return list.map(c => c.id === id ? activateInvestment(c, now) : pauseInvestment(c, now));
  });
}

export function maxCommander(id: string) {
  update(list => {
    if (!list.some(c => c.id === id && isActiveCommander(c))) return list;
    return list.map(c => c.id === id ? { ...c, maxedAt: Math.max(c.startedAt!, Date.now(),
      ...(c.pauses ?? []).map(pause => pause.resumedAt ?? pause.pausedAt)) } : c);
  });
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
  const currentPause = (commander.pauses ?? []).find(pause => pause.resumedAt === null);
  if (isCommanderPaused(commander) && currentPause && startedAt > currentPause.pausedAt) return "Start date cannot be after the pause date.";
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
