export type Commander = {
  id: string;
  name: string;
  note: string;
  startedAt: number | null;
  maxedAt: number | null;
};

export type GamingData = { version: 1; updatedAt: string; commanders: Commander[] };

export function emptyPlanner(): GamingData {
  return { version: 1, updatedAt: "", commanders: [] };
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && Number.isFinite(new Date(value).getTime());
}

export function normalizePlanner(raw: unknown): GamingData {
  if (!raw || typeof raw !== "object") return emptyPlanner();
  const data = raw as Partial<GamingData>;
  const commanders: Commander[] = [];
  for (const entry of Array.isArray(data.commanders) ? data.commanders : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || !entry.name.trim()) continue;
    const startedAt = validTime(entry.startedAt) ? entry.startedAt : null;
    commanders.push({
      id: entry.id, name: entry.name.trim(), note: typeof entry.note === "string" ? entry.note : "",
      startedAt, maxedAt: startedAt !== null && validTime(entry.maxedAt) && entry.maxedAt >= startedAt ? entry.maxedAt : null,
    });
  }
  return { version: 1, updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "", commanders };
}

export function durationLabel(milliseconds: number) {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return minutes ? `${minutes}m` : "Under 1 min";
}
