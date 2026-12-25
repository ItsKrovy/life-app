import { parseTotal } from "./gold-heads";
import { createModuleStore } from "@/lib/module-store";
import { EXPERTISED_SKILLS, isSkillLevel, STARTING_SKILLS, type SkillLevels } from "./commander-skills";
import { isFortChestCount, type FortRally } from "./fort-rewards";
import { emptyPlanner, getCommanderSkillLevels, isActiveCommander, isCommanderPaused, normalizePlanner, type Commander, type QueueNote } from "./types";

export const gamingStore = createModuleStore({
  id: "gaming",
  title: "Rise of Kingdoms",
  blobPath: "gaming/data.json",
  localKey: "life:gaming-v1",
  defaultValue: emptyPlanner,
  normalize: normalizePlanner,
  getUpdatedAt: data => data.updatedAt,
  saveDebounceMs: 5_000,
});

export function addFortRally(input: string): string | undefined {
  const text = input.trim();
  const chests = Number(text);
  if (!/^\d+$/.test(text) || !isFortChestCount(chests)) return "Enter a positive whole number of chests.";

  const rally: FortRally = { id: crypto.randomUUID(), recordedAt: Date.now(), chests };
  gamingStore.set(data => ({
    ...data,
    updatedAt: new Date(rally.recordedAt).toISOString(),
    fortRallies: [rally, ...(data.fortRallies ?? [])].sort((a, b) => b.recordedAt - a.recordedAt),
  }));
}

export function removeFortRally(id: string) {
  gamingStore.set(data => {
    const rallies = data.fortRallies ?? [];
    if (!rallies.some(rally => rally.id === id)) return data;
    return { ...data, updatedAt: new Date().toISOString(), fortRallies: rallies.filter(rally => rally.id !== id) };
  });
}

function update(change: (commanders: Commander[]) => Commander[], changeNotes?: (notes: QueueNote[]) => QueueNote[]) {
  gamingStore.set(data => {
    const commanders = change(data.commanders);
    if (commanders === data.commanders) return data;
    return { ...data, updatedAt: new Date().toISOString(), commanders,
      ...(changeNotes ? { queueNotes: changeNotes(data.queueNotes ?? []) } : {}) };
  });
}

function moveQueueNotes(notes: QueueNote[], beforeCommanderId: string, movedAt: number): QueueNote[] {
  return notes.map(note => note.beforeCommanderId === beforeCommanderId && note.movedAt === null
    ? { ...note, movedAt } : note);
}

function updateQueueNotes(change: (notes: QueueNote[]) => QueueNote[]) {
  gamingStore.set(data => {
    const previous = data.queueNotes ?? [];
    const queueNotes = change(previous);
    return queueNotes === previous ? data : { ...data, updatedAt: new Date().toISOString(), queueNotes };
  });
}

export function addQueueNote(beforeCommanderId: string, text: string, saveToReminders = false, position?: "after"): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return "Enter a reminder note.";
  if (!beforeCommanderId.trim() || (!saveToReminders &&
    !gamingStore.get().commanders.some(commander => commander.id === beforeCommanderId && commander.startedAt === null))) {
    return "This commander is no longer in the queue.";
  }
  updateQueueNotes(notes => [...notes, { id: crypto.randomUUID(), text: trimmed, beforeCommanderId,
    movedAt: saveToReminders ? Date.now() : null, ...(position === "after" ? { position } : {}) }]);
}

export function setQueueNote(id: string, text: string): void {
  updateQueueNotes(notes => {
    if (!notes.some(note => note.id === id && note.text !== text)) return notes;
    return notes.map(note => note.id === id ? { ...note, text } : note);
  });
}

export function removeQueueNote(id: string): void {
  updateQueueNotes(notes => notes.some(note => note.id === id) ? notes.filter(note => note.id !== id) : notes);
}

function commanderNameError(name: string, commanders: Commander[], exceptId?: string): string | undefined {
  if (!name) return "Enter a commander name.";
  if (commanders.some(c => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase())) {
    return "This commander is already in your planner.";
  }
}

export function addCommander(name: string, start: boolean): string | undefined {
  const trimmed = name.trim();
  const commanders = gamingStore.get().commanders;
  const error = commanderNameError(trimmed, commanders);
  if (error) return error;
  if (start && commanders.some(isActiveCommander)) return "Pause or finish your active investment first.";
  update(list => [...list, { id: crypto.randomUUID(), name: trimmed, note: "", startedAt: start ? Date.now() : null, maxedAt: null, pauses: [] }]);
}

export function renameQueuedCommander(id: string, name: string): string | undefined {
  const trimmed = name.trim();
  const commanders = gamingStore.get().commanders;
  const commander = commanders.find(c => c.id === id && c.startedAt === null);
  if (!commander) return "Энэ жанжин дараалалд байхгүй байна.";
  if (commander.name === trimmed) return;
  const error = commanderNameError(trimmed, commanders, id);
  if (error) return error;
  update(list => list.map(c => c.id === id ? { ...c, name: trimmed } : c));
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
  }, notes => moveQueueNotes(notes, id, now));
}

export function switchCommander(id: string) {
  const now = Date.now();
  update(list => {
    const target = list.find(c => c.id === id);
    if (!target || target.maxedAt !== null || isActiveCommander(target)) return list;
    return list.map(c => c.id === id ? activateInvestment(c, now) : pauseInvestment(c, now));
  }, notes => moveQueueNotes(notes, id, now));
}

export function maxCommander(id: string) {
  update(list => {
    if (!list.some(c => c.id === id && isActiveCommander(c))) return list;
    return list.map(c => c.id === id ? { ...c, skillLevels: EXPERTISED_SKILLS, maxedAt: Math.max(c.startedAt!, Date.now(),
      ...(c.pauses ?? []).map(pause => pause.resumedAt ?? pause.pausedAt)) } : c);
  });
}

export function setCommanderSkillLevel(id: string, slot: number, level: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= STARTING_SKILLS.length || !isSkillLevel(level) || (slot === 0 && level === 0)) return;
  update(list => {
    const commander = list.find(c => c.id === id);
    if (!commander || commander.maxedAt !== null) return list;
    const current = getCommanderSkillLevels(commander);
    if (current[slot] === level) return list;
    const skillLevels: [...SkillLevels] = [...current];
    skillLevels[slot] = level;
    return list.map(c => c === commander ? { ...c, skillLevels } : c);
  });
}

export function setCommanderUsesGoldHeads(id: string, usesGoldHeads: boolean) {
  update(list => {
    const commander = list.find(c => c.id === id);
    if (!commander || (commander.usesGoldHeads ?? true) === usesGoldHeads) return list;
    return list.map(c => c === commander ? { ...c, usesGoldHeads } : c);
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
  const now = Date.now();
  update(list => list.some(c => c.id === id && c.maxedAt === null)
    ? list.filter(c => c.id !== id || c.maxedAt !== null) : list, notes => moveQueueNotes(notes, id, now));
}

export function recordGoldHeads(input: string) {
  const total = parseTotal(input);
  if (total === null) return "0 эсвэл түүнээс их бүхэл тоо оруулна уу.";
  gamingStore.set(data => {
    const entries = data.goldHeads ?? [];
    const recordedAt = Math.max(Date.now(), (entries[0]?.recordedAt ?? 0) + 1);
    return { ...data, updatedAt: new Date(recordedAt).toISOString(),
      goldHeads: [{ id: crypto.randomUUID(), recordedAt, total }, ...entries] };
  });
}

export function undoGoldHeads(id: string) {
  gamingStore.set(data => data.goldHeads?.[0]?.id !== id ? data :
    { ...data, updatedAt: new Date().toISOString(), goldHeads: data.goldHeads.slice(1) });
}
