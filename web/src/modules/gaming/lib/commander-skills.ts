export const SKILL_LEVELS = [0, 1, 2, 3, 4, 5] as const;
export type SkillLevel = (typeof SKILL_LEVELS)[number];
export type UnlockedSkillLevel = Exclude<SkillLevel, 0>;
export type SkillLevels = readonly [UnlockedSkillLevel, SkillLevel, SkillLevel, SkillLevel];

export const STARTING_SKILLS: SkillLevels = [1, 1, 1, 1];
export const EXPERTISED_SKILLS: SkillLevels = [5, 5, 5, 5];

// Standard legendary skill upgrade costs in order, excluding summoning.
// The next upgrade costs the same regardless of which skill receives it.
export const GOLD_HEAD_COSTS = [10, 10, 15, 15, 30, 30, 40, 40, 45, 45, 50, 50, 75, 75, 80, 80];
export const TOTAL_GOLD_HEADS = GOLD_HEAD_COSTS.reduce((sum, cost) => sum + cost, 0);

export function isSkillLevel(value: unknown): value is SkillLevel {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 5;
}

export function normalizeSkillLevels(value: unknown): SkillLevels | undefined {
  if (!Array.isArray(value) || value.length !== STARTING_SKILLS.length) return;
  const [first, second, third, fourth] = value;
  if (isSkillLevel(first) && first !== 0 && isSkillLevel(second) && isSkillLevel(third) && isSkillLevel(fourth)) {
    return [first, second, third, fourth];
  }
}

export function getSkillProgress(levels: SkillLevels) {
  const upgrades = levels.reduce<number>((sum, level) => sum + Math.max(0, level - 1), 0);
  const invested = GOLD_HEAD_COSTS.slice(0, upgrades).reduce((sum, cost) => sum + cost, 0);
  return { upgrades, invested, remaining: TOTAL_GOLD_HEADS - invested, expertised: upgrades === GOLD_HEAD_COSTS.length };
}
