export type InvestmentPause = { pausedAt: number; resumedAt: number | null };

export type Commander = {
  id: string;
  name: string;
  note: string;
  startedAt: number | null;
  maxedAt: number | null;
  pauses?: InvestmentPause[];
};

export type QueueNote = {
  id: string;
  text: string;
  beforeCommanderId: string;
  movedAt: number | null;
  position?: "after";
};

export type GamingData = { version: 1; updatedAt: string; commanders: Commander[]; queueNotes?: QueueNote[] };

export function emptyPlanner(): GamingData {
  return { version: 1, updatedAt: "", commanders: [], queueNotes: [] };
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

export function normalizePlanner(raw: unknown): GamingData {
  if (!raw || typeof raw !== "object") return emptyPlanner();
  const data = raw as Partial<GamingData>;
  const commanders: Commander[] = [];
  for (const entry of Array.isArray(data.commanders) ? data.commanders : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const startedAt = validTime(entry.startedAt) ? entry.startedAt : null;
    const maxedAt = startedAt !== null && validTime(entry.maxedAt) && entry.maxedAt >= startedAt ? entry.maxedAt : null;
    commanders.push({
      id: entry.id, name: entry.name.trim(), note: typeof entry.note === "string" ? entry.note : "",
      startedAt, maxedAt, pauses: startedAt === null ? [] : normalizePauses(entry.pauses, maxedAt),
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
  return { version: 1, updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "", commanders, queueNotes };
}

export function durationLabel(milliseconds: number) {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return minutes ? `${minutes}m` : "Under 1 min";
}
