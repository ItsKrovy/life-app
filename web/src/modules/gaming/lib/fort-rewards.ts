export type FortRally = { id: string; recordedAt: number; chests: number };

// The sample shows 90k wood, 45k stone, 30k food and 10k gold. Each
// chest grants one resource, so dividing by the payouts gives 20 drops.
export const FORT_REWARDS = [
  { id: "wood", label: "Wood", payout: 10_000, sampleDrops: 9 },
  { id: "stone", label: "Stone", payout: 7_500, sampleDrops: 6 },
  { id: "food", label: "Food", payout: 10_000, sampleDrops: 3 },
  { id: "gold", label: "Gold", payout: 5_000, sampleDrops: 2 },
] as const;

export const FORT_REWARD_SAMPLE_SIZE = FORT_REWARDS.reduce((sum, reward) => sum + reward.sampleDrops, 0);

export function isFortChestCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function normalizeFortRallies(raw: unknown): FortRally[] {
  const rallies: FortRally[] = [];
  const seen = new Set<string>();
  for (const rally of Array.isArray(raw) ? raw : []) {
    if (!rally || typeof rally.id !== "string" || !rally.id || seen.has(rally.id) ||
      !isFortChestCount(rally.chests) || typeof rally.recordedAt !== "number" || rally.recordedAt < 0 ||
      !Number.isFinite(new Date(rally.recordedAt).getTime())) continue;
    seen.add(rally.id);
    rallies.push({ id: rally.id, chests: rally.chests, recordedAt: rally.recordedAt });
  }
  return rallies.sort((a, b) => b.recordedAt - a.recordedAt);
}
