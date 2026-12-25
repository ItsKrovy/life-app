import { normalizeGoldHeads, type GoldHeadEntry } from "./gold-heads";
import { EXPERTISED_SKILLS, normalizeSkillLevels, STARTING_SKILLS, type SkillLevels } from "./commander-skills";
import { normalizeFortRallies, type FortRally } from "./fort-rewards";
import { normalizeSpeedupSnapshots, type SpeedupSnapshot } from "./speedups";

export type InvestmentPause = { pausedAt: number; resumedAt: number | null };

export type Commander = {
  id: string;
  name: string;
  note: string;
  startedAt: number | null;
  maxedAt: number | null;
  pauses?: InvestmentPause[];
  skillLevels?: SkillLevels;
  usesGoldHeads?: boolean;
};

export type QueueNote = {
  id: string;
  text: string;
  beforeCommanderId: string;
  movedAt: number | null;
  position?: "after";
};

export type GearCheckpoint = "blueprintsDone" | "forgedDone";

export type GearItem = {
  id: string;
  name: string;
  note: string;
  blueprintsDone: boolean;
  forgedDone: boolean;
  completedAt: number | null;
};

export type GearNote = { id: string; text: string; gearId?: string };

export type GamingData = {
  version: 1;
  updatedAt: string;
  commanders: Commander[];
  queueNotes?: QueueNote[];
  gear?: GearItem[];
  gearNotes?: GearNote[];
  speedups?: SpeedupSnapshot[];
  fortRallies?: FortRally[];
  goldHeads?: GoldHeadEntry[];
};

export function emptyPlanner(): GamingData {
  return { version: 1, updatedAt: "", commanders: [], queueNotes: [], gear: [], gearNotes: [], speedups: [], fortRallies: [], goldHeads: [] };
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && Number.isFinite(new Date(value).getTime());
}

function normalizePauses(raw: unknown, maxedAt: number | null): InvestmentPause[] {
  const pauses: InvestmentPause[] = [];
  for (const value of Array.isArray(raw) ? raw : []) {
    if (!value || typeof value !== "object" || !validTime(value.pausedAt)) continue;
    if (value.resumedAt !== null && (!validTime(value.resumedAt) || value.resumedAt < value.pausedAt)) continue;
    if (maxedAt !== null && value.pausedAt >= maxedAt) continue;
    pauses.push({ pausedAt: value.pausedAt, resumedAt: maxedAt === null ? value.resumedAt
      : Math.min(value.resumedAt ?? maxedAt, maxedAt) });
  }
  pauses.sort((a, b) => a.pausedAt - b.pausedAt);
  const merged: InvestmentPause[] = [];
  for (const pause of pauses) {
    const previous = merged.at(-1);
    if (!previous || (previous.resumedAt !== null && pause.pausedAt > previous.resumedAt)) {
      merged.push({ ...pause });
    } else {
      previous.resumedAt = previous.resumedAt === null || pause.resumedAt === null
        ? null : Math.max(previous.resumedAt, pause.resumedAt);
    }
  }
  return merged;
}

export function isCommanderPaused(commander: Commander): boolean {
  return commander.startedAt !== null && commander.maxedAt === null &&
    (commander.pauses ?? []).some(pause => pause.resumedAt === null);
}

export function isActiveCommander(commander: Commander): boolean {
  return commander.startedAt !== null && commander.maxedAt === null && !isCommanderPaused(commander);
}

export function getCommanderSkillLevels(commander: Commander): SkillLevels {
  return commander.maxedAt === null ? commander.skillLevels ?? STARTING_SKILLS : EXPERTISED_SKILLS;
}

/** Count investment time only; clipping also keeps start-date corrections accurate. */
export function investedDuration(commander: Commander, now: number): number {
  if (commander.startedAt === null) return 0;
  const end = commander.maxedAt ?? now;
  if (!validTime(end)) return 0;
  const paused = normalizePauses(commander.pauses, commander.maxedAt).reduce((sum, pause) =>
    sum + Math.max(0, Math.min(pause.resumedAt ?? end, end) - Math.max(pause.pausedAt, commander.startedAt!)), 0);
  return Math.max(0, end - commander.startedAt - paused);
}

export function isGearComplete(item: GearItem): boolean {
  return item.blueprintsDone && item.forgedDone;
}

function normalizeGear(raw: unknown): GearItem[] {
  const items: GearItem[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || seen.has(entry.id) ||
      typeof entry.name !== "string" || !entry.name.trim()) continue;
    seen.add(entry.id);
    // Former investment history becomes completed gear. A running investment
    // does not tell us whether either checkpoint was actually reached.
    const legacyComplete = entry.blueprintsDone === undefined && entry.forgedDone === undefined &&
      validTime(entry.startedAt) && validTime(entry.maxedAt) && entry.maxedAt >= entry.startedAt;
    const blueprintsDone = entry.blueprintsDone === true || legacyComplete;
    const forgedDone = entry.forgedDone === true || legacyComplete;
    items.push({
      id: entry.id, name: entry.name.trim(), note: typeof entry.note === "string" ? entry.note : "",
      blueprintsDone, forgedDone,
      completedAt: blueprintsDone && forgedDone
        ? validTime(entry.completedAt) ? entry.completedAt : legacyComplete ? entry.maxedAt : 0
        : null,
    });
  }
  return items;
}

function normalizeGearNotes(raw: unknown, legacy: unknown): GearNote[] {
  // Prefer the new collection even when empty, so deleted notes stay deleted.
  const current = Array.isArray(raw);
  const notes: GearNote[] = [];
  const seen = new Set<string>();
  for (const entry of current ? raw : Array.isArray(legacy) ? legacy : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || seen.has(entry.id) || typeof entry.text !== "string") continue;
    seen.add(entry.id);
    const gearId = current ? entry.gearId : entry.beforeGearId;
    notes.push({ id: entry.id, text: entry.text, ...(typeof gearId === "string" && gearId ? { gearId } : {}) });
  }
  return notes;
}

export function normalizePlanner(raw: unknown): GamingData {
  if (!raw || typeof raw !== "object") return emptyPlanner();
  const data = raw as Partial<GamingData> & { gearQueueNotes?: unknown };
  const commanders: Commander[] = [];
  for (const entry of Array.isArray(data.commanders) ? data.commanders : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const startedAt = validTime(entry.startedAt) ? entry.startedAt : null;
    const maxedAt = startedAt !== null && validTime(entry.maxedAt) && entry.maxedAt >= startedAt ? entry.maxedAt : null;
    const skillLevels = normalizeSkillLevels(entry.skillLevels);
    commanders.push({
      id: entry.id, name: entry.name.trim(), note: typeof entry.note === "string" ? entry.note : "",
      startedAt, maxedAt, pauses: startedAt === null ? [] : normalizePauses(entry.pauses, maxedAt),
      ...(skillLevels ? { skillLevels } : {}),
      ...(typeof entry.usesGoldHeads === "boolean" ? { usesGoldHeads: entry.usesGoldHeads } : {}),
    });
  }
  const queueNotes: QueueNote[] = [];
  const seenNotes = new Set<string>();
  for (const entry of Array.isArray(data.queueNotes) ? data.queueNotes : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || seenNotes.has(entry.id) ||
      typeof entry.text !== "string" || typeof entry.beforeCommanderId !== "string" || !entry.beforeCommanderId) continue;
    seenNotes.add(entry.id);
    const commander = commanders.find(value => value.id === entry.beforeCommanderId);
    // Old or remote copies can still contain a pending note after its commander
    // leaves the queue. Recover its placement without inventing a new timestamp.
    const movedAt = validTime(entry.movedAt) ? entry.movedAt
      : commander?.startedAt === null ? null : commander?.startedAt ?? 0;
    queueNotes.push({ id: entry.id, text: entry.text, beforeCommanderId: entry.beforeCommanderId, movedAt,
      ...(entry.position === "after" ? { position: "after" } : {}) });
  }
  return { version: 1, updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "", commanders, queueNotes,
    gear: normalizeGear(data.gear), gearNotes: normalizeGearNotes(data.gearNotes, data.gearQueueNotes),
    goldHeads: normalizeGoldHeads(data.goldHeads),
    speedups: normalizeSpeedupSnapshots(data.speedups), fortRallies: normalizeFortRallies(data.fortRallies) };
}

export function durationLabel(milliseconds: number) {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return minutes ? `${minutes}m` : "Under 1 min";
}
