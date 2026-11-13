export type InvestmentPause = { pausedAt: number; resumedAt: number | null };

export type Investment = {
  id: string;
  name: string;
  note: string;
  startedAt: number | null;
  maxedAt: number | null;
  pauses?: InvestmentPause[];
};

export type Commander = Investment;

export type PlannerQueueNote = {
  id: string;
  text: string;
  beforeItemId: string;
  movedAt: number | null;
  position?: "after";
};

// Preserve the existing commander document shape while keeping gear targets explicit.
export type QueueNote = Omit<PlannerQueueNote, "beforeItemId"> & { beforeCommanderId: string };
export type GearQueueNote = Omit<PlannerQueueNote, "beforeItemId"> & { beforeGearId: string };
export type PlannerKind = "commanders" | "gearing";
export type GamingData = {
  version: 1;
  updatedAt: string;
  commanders: Investment[];
  queueNotes?: QueueNote[];
  gear?: Investment[];
  gearQueueNotes?: GearQueueNote[];
};

export function emptyPlanner(): GamingData {
  return { version: 1, updatedAt: "", commanders: [], queueNotes: [], gear: [], gearQueueNotes: [] };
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

/** Count investment time only; clipping also keeps start-date corrections accurate. */
export function investedDuration(commander: Commander, now: number): number {
  if (commander.startedAt === null) return 0;
  const end = commander.maxedAt ?? now;
  if (!validTime(end)) return 0;
  const paused = normalizePauses(commander.pauses, commander.maxedAt).reduce((sum, pause) =>
    sum + Math.max(0, Math.min(pause.resumedAt ?? end, end) - Math.max(pause.pausedAt, commander.startedAt!)), 0);
  return Math.max(0, end - commander.startedAt - paused);
}

function normalizeInvestments(raw: unknown): Investment[] {
  const commanders: Investment[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const startedAt = validTime(entry.startedAt) ? entry.startedAt : null;
    const maxedAt = startedAt !== null && validTime(entry.maxedAt) && entry.maxedAt >= startedAt ? entry.maxedAt : null;
    commanders.push({
      id: entry.id, name: entry.name.trim(), note: typeof entry.note === "string" ? entry.note : "",
      startedAt, maxedAt, pauses: startedAt === null ? [] : normalizePauses(entry.pauses, maxedAt),
    });
  }
  return commanders;
}

function normalizeQueueNotes(raw: unknown, commanders: Investment[], targetKey: "beforeCommanderId" | "beforeGearId"): PlannerQueueNote[] {
  const queueNotes: PlannerQueueNote[] = [];
  const seenNotes = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || seenNotes.has(entry.id) ||
      typeof entry.text !== "string" || typeof entry[targetKey] !== "string" || !entry[targetKey]) continue;
    seenNotes.add(entry.id);
    const commander = commanders.find(value => value.id === entry[targetKey]);
    // Old or remote copies can still contain a pending note after its commander
    // leaves the queue. Recover its placement without inventing a new timestamp.
    const movedAt = validTime(entry.movedAt) ? entry.movedAt
      : commander?.startedAt === null ? null : commander?.startedAt ?? 0;
    queueNotes.push({ id: entry.id, text: entry.text, beforeItemId: entry[targetKey], movedAt,
      ...(entry.position === "after" ? { position: "after" } : {}) });
  }
  return queueNotes;
}

export function normalizePlanner(raw: unknown): GamingData {
  if (!raw || typeof raw !== "object") return emptyPlanner();
  const data = raw as Partial<GamingData>;
  const commanders = normalizeInvestments(data.commanders);
  const gear = normalizeInvestments(data.gear);
  return {
    version: 1, updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "", commanders, gear,
    queueNotes: normalizeQueueNotes(data.queueNotes, commanders, "beforeCommanderId")
      .map(({ beforeItemId, ...note }) => ({ ...note, beforeCommanderId: beforeItemId })),
    gearQueueNotes: normalizeQueueNotes(data.gearQueueNotes, gear, "beforeGearId")
      .map(({ beforeItemId, ...note }) => ({ ...note, beforeGearId: beforeItemId })),
  };
}

export function durationLabel(milliseconds: number) {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return minutes ? `${minutes}m` : "Under 1 min";
}
