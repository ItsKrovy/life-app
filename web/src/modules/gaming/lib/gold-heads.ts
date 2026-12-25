import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { GOLD_HEAD_COSTS, getSkillProgress, STARTING_SKILLS, TOTAL_GOLD_HEADS, type SkillLevels } from "./commander-skills";
import type { GamingData } from "./types";

export type GoldHeadEntry = { id: string; recordedAt: number; total: number };

export function validTotal(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
}

export function parseTotal(input: string) {
  const text = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
  const total = Number(text.replaceAll(",", ""));
  return validTotal(total) ? total : null;
}

export function normalizeGoldHeads(raw: unknown): GoldHeadEntry[] {
  const entries: GoldHeadEntry[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(raw) ? raw : []) {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id) || !validTotal(row.total) ||
      !Number.isSafeInteger(row.recordedAt) || row.recordedAt < 0 || row.recordedAt > 253402214399999) continue;
    seen.add(row.id);
    entries.push({ id: row.id, recordedAt: row.recordedAt, total: row.total });
  }
  return entries.sort((a, b) => b.recordedAt - a.recordedAt);
}

const milestones = [4, 8, 12, 16].map(upgrades => ({
  upgrades, cost: GOLD_HEAD_COSTS.slice(0, upgrades).reduce((sum, cost) => sum + cost, 0),
}));

/** Each comparison uses the same inventory independently. No skills are assigned or spent. */
export function goldHeadReport(data: GamingData) {
  const entries = data.goldHeads ?? [];
  const latest = entries[0];
  const first = entries.at(-1);
  const total = latest?.total ?? 0;
  const day = (entry: GoldHeadEntry) => Date.parse(calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(entry.recordedAt)));
  const lastDay = latest ? day(latest) : 0;
  const days = first ? (lastDay - day(first)) / 86_400_000 : 0;
  const net = first ? total - first.total : 0;
  const daily = days > 0 ? net / days : null;

  function target(levels: SkillLevels) {
    const { invested, remaining, upgrades } = getSkillProgress(levels);
    const missing = Math.max(0, remaining - total);
    let left = total;
    let index = upgrades;
    while (index < GOLD_HEAD_COSTS.length && left >= GOLD_HEAD_COSTS[index]) left -= GOLD_HEAD_COSTS[index++];
    const etaDays = missing && net > 0 && days > 0 ? Math.ceil(missing * days / net) : null;
    const projected = etaDays ? lastDay + etaDays * 86_400_000 : null;
    return {
      skills: levels.join(""), invested, remaining, missing, surplus: Math.max(0, total - remaining),
      percent: remaining ? Math.floor(1000 * Math.min(total, remaining) / remaining) / 10 : 100,
      affordable: index - upgrades, next: index < GOLD_HEAD_COSTS.length ? GOLD_HEAD_COSTS[index] - left : null,
      etaDays, eta: projected && projected < Date.UTC(10000, 0) ? new Date(projected).toISOString().slice(0, 10) : null,
    };
  }

  return {
    total, net, days, daily, cost: TOTAL_GOLD_HEADS, fresh: target(STARTING_SKILLS),
    milestones: milestones.map(row => ({ ...row, missing: Math.max(0, row.cost - total) })),
    commanders: data.commanders.filter(c => c.maxedAt === null && c.usesGoldHeads !== false)
      .map(c => ({ id: c.id, name: c.name, ...target(c.skillLevels ?? STARTING_SKILLS) })),
    history: entries.map((entry, i) => ({ ...entry, change: entries[i + 1] ? entry.total - entries[i + 1].total : null })),
  };
}
