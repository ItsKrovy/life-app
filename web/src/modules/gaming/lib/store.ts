import { createModuleStore } from "@/lib/module-store";
import { emptyPlanner, isActiveCommander, isCommanderPaused, normalizePlanner, type Commander, type GamingData, type PlannerKind, type PlannerQueueNote } from "./types";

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

export function plannerItems(data: GamingData, kind: PlannerKind): Commander[] {
  return kind === "commanders" ? data.commanders : data.gear ?? [];
}

export function plannerNotes(data: GamingData, kind: PlannerKind): PlannerQueueNote[] {
  return kind === "commanders"
    ? (data.queueNotes ?? []).map(({ beforeCommanderId, ...note }) => ({ ...note, beforeItemId: beforeCommanderId }))
    : (data.gearQueueNotes ?? []).map(({ beforeGearId, ...note }) => ({ ...note, beforeItemId: beforeGearId }));
}

function createPlannerActions(kind: PlannerKind) {
  const itemsKey = kind === "commanders" ? "commanders" : "gear";
  const subject = kind === "commanders" ? "commander" : "gear item";
  const getItems = (data: GamingData) => plannerItems(data, kind);
  const getNotes = (data: GamingData) => plannerNotes(data, kind);
  const serializeNotes = (notes: PlannerQueueNote[]) => kind === "commanders"
    ? { queueNotes: notes.map(({ beforeItemId, ...note }) => ({ ...note, beforeCommanderId: beforeItemId })) }
    : { gearQueueNotes: notes.map(({ beforeItemId, ...note }) => ({ ...note, beforeGearId: beforeItemId })) };

  function update(change: (commanders: Commander[]) => Commander[], changeNotes?: (notes: PlannerQueueNote[]) => PlannerQueueNote[]) {
    gamingStore.set(data => {
      const previous = getItems(data);
      const commanders = change(previous);
      if (commanders === previous) return data;
      return { ...data, updatedAt: new Date().toISOString(), [itemsKey]: commanders,
        ...(changeNotes ? serializeNotes(changeNotes(getNotes(data))) : {}) };
    });
  }

  function moveQueueNotes(notes: PlannerQueueNote[], beforeItemId: string, movedAt: number): PlannerQueueNote[] {
    return notes.map(note => note.beforeItemId === beforeItemId && note.movedAt === null
      ? { ...note, movedAt } : note);
  }

  function updateQueueNotes(change: (notes: PlannerQueueNote[]) => PlannerQueueNote[]) {
    gamingStore.set(data => {
      const previous = getNotes(data);
      const queueNotes = change(previous);
      return queueNotes === previous ? data : { ...data, updatedAt: new Date().toISOString(), ...serializeNotes(queueNotes) };
    });
  }

  function addQueueNote(beforeItemId: string, text: string, saveToReminders = false, position?: "after"): string | undefined {
    const trimmed = text.trim();
    if (!trimmed) return "Enter a reminder note.";
    if (!beforeItemId.trim() || (!saveToReminders &&
      !getItems(gamingStore.get()).some(commander => commander.id === beforeItemId && commander.startedAt === null))) {
      return `This ${subject} is no longer in the queue.`;
    }
    updateQueueNotes(notes => [...notes, { id: crypto.randomUUID(), text: trimmed, beforeItemId,
      movedAt: saveToReminders ? Date.now() : null, ...(position === "after" ? { position } : {}) }]);
  }

  function setQueueNote(id: string, text: string): void {
    updateQueueNotes(notes => {
      if (!notes.some(note => note.id === id && note.text !== text)) return notes;
      return notes.map(note => note.id === id ? { ...note, text } : note);
    });
  }

  function removeQueueNote(id: string): void {
    updateQueueNotes(notes => notes.some(note => note.id === id) ? notes.filter(note => note.id !== id) : notes);
  }

  function addCommander(name: string, start: boolean): string | undefined {
    const trimmed = name.trim();
    if (!trimmed) return `Enter a ${subject} name.`;
    const commanders = getItems(gamingStore.get());
    if (commanders.some(c => c.name.toLowerCase() === trimmed.toLowerCase())) return `This ${subject} is already in your planner.`;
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

  function pauseCommander(id: string) {
    const now = Date.now();
    update(list => {
      if (!list.some(c => c.id === id && isActiveCommander(c))) return list;
      return list.map(c => c.id === id ? pauseInvestment(c, now) : c);
    });
  }

  function startCommander(id: string) {
    const now = Date.now();
    update(list => {
      if (list.some(isActiveCommander)) return list;
      const target = list.find(c => c.id === id);
      if (!target || target.maxedAt !== null || (target.startedAt !== null && !isCommanderPaused(target))) return list;
      return list.map(c => c.id === id ? activateInvestment(c, now) : c);
    }, notes => moveQueueNotes(notes, id, now));
  }

  function switchCommander(id: string) {
    const now = Date.now();
    update(list => {
      const target = list.find(c => c.id === id);
      if (!target || target.maxedAt !== null || isActiveCommander(target)) return list;
      return list.map(c => c.id === id ? activateInvestment(c, now) : pauseInvestment(c, now));
    }, notes => moveQueueNotes(notes, id, now));
  }

  function maxCommander(id: string) {
    update(list => {
      if (!list.some(c => c.id === id && isActiveCommander(c))) return list;
      return list.map(c => c.id === id ? { ...c, maxedAt: Math.max(c.startedAt!, Date.now(),
        ...(c.pauses ?? []).map(pause => pause.resumedAt ?? pause.pausedAt)) } : c);
    });
  }

  function setCommanderNote(id: string, note: string) {
    update(list => list.some(c => c.id === id && c.note !== note)
      ? list.map(c => c.id === id ? { ...c, note } : c) : list);
  }

  function setCommanderStartDate(id: string, startedAt: number): string | undefined {
    if (startedAt < 0 || !Number.isFinite(new Date(startedAt).getTime())) return "Enter a valid start date.";
    const commander = getItems(gamingStore.get()).find(c => c.id === id);
    if (!commander || commander.startedAt === null) return `This ${subject} has no investment to edit.`;
    if (startedAt > Date.now()) return "Start date cannot be in the future.";
    if (commander.maxedAt !== null && startedAt > commander.maxedAt) return "Start date cannot be after the maxed date.";
    const currentPause = (commander.pauses ?? []).find(pause => pause.resumedAt === null);
    if (isCommanderPaused(commander) && currentPause && startedAt > currentPause.pausedAt) return "Start date cannot be after the pause date.";
    if (commander.startedAt === startedAt) return;
    update(list => list.map(c => c.id === id ? { ...c, startedAt } : c));
  }

  function moveCommander(id: string, direction: -1 | 1) {
    update(list => {
      const queue = list.filter(c => c.startedAt === null);
      const index = queue.findIndex(c => c.id === id);
      const neighbor = queue[index + direction];
      if (index < 0 || !neighbor) return list;
      return list.map(c => c.id === id ? neighbor : c.id === neighbor.id ? queue[index] : c);
    });
  }

  function removeCommander(id: string) {
    const now = Date.now();
    update(list => list.some(c => c.id === id && c.maxedAt === null)
      ? list.filter(c => c.id !== id || c.maxedAt !== null) : list, notes => moveQueueNotes(notes, id, now));
  }

  return {
    add: addCommander, pause: pauseCommander, start: startCommander, switchTo: switchCommander,
    max: maxCommander, setNote: setCommanderNote, setStartDate: setCommanderStartDate,
    move: moveCommander, remove: removeCommander, addQueueNote, setQueueNote, removeQueueNote,
  };
}

export const commanderActions = createPlannerActions("commanders");
export const gearingActions = createPlannerActions("gearing");

// Existing commander callers keep the same API.
export const {
  add: addCommander, pause: pauseCommander, start: startCommander, switchTo: switchCommander,
  max: maxCommander, setNote: setCommanderNote, setStartDate: setCommanderStartDate,
  move: moveCommander, remove: removeCommander, addQueueNote, setQueueNote, removeQueueNote,
} = commanderActions;
