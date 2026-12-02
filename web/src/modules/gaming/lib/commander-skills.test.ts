import assert from "node:assert/strict";
import { test } from "node:test";
import { getSkillProgress, normalizeSkillLevels } from "./commander-skills";
import { gamingStore, maxCommander, setCommanderSkillLevel, setCommanderUsesGoldHeads } from "./store";
import { getCommanderSkillLevels, normalizePlanner } from "./types";

const commander = { id: "ysg", name: "Yi Seong-Gye", note: "Keep this", startedAt: 1, maxedAt: null };

test("legendary sculpture costs depend on total skill upgrades and locked skills are free", () => {
  assert.deepEqual(getSkillProgress([1, 0, 0, 0]), { upgrades: 0, invested: 0, remaining: 690, expertised: false });
  assert.deepEqual(getSkillProgress([5, 1, 0, 0]), { upgrades: 4, invested: 50, remaining: 640, expertised: false });
  assert.deepEqual(getSkillProgress([3, 3, 1, 1]), getSkillProgress([5, 1, 0, 0]));
  assert.deepEqual(getSkillProgress([5, 5, 5, 4]), { upgrades: 15, invested: 610, remaining: 80, expertised: false });
  assert.deepEqual(getSkillProgress([5, 5, 5, 5]), { upgrades: 16, invested: 690, remaining: 0, expertised: true });
});

test("normalization keeps valid skill levels, falls back for legacy entries, and respects completed history", () => {
  const [tracked, legacy, maxed] = normalizePlanner({ commanders: [
    { ...commander, skillLevels: [5, 1, 0, 0], usesGoldHeads: false },
    { ...commander, id: "legacy" },
    { ...commander, id: "maxed", maxedAt: 2 },
  ] }).commanders;
  assert.deepEqual(getCommanderSkillLevels(tracked), [5, 1, 0, 0]);
  assert.equal(tracked.usesGoldHeads, false);
  assert.deepEqual(getCommanderSkillLevels(legacy), [1, 1, 1, 1]);
  assert.deepEqual(getCommanderSkillLevels(maxed), [5, 5, 5, 5]);
  for (const invalid of [[0, 1, 1, 1], [1, 1, 1, 6], [1, 1, 1], [5, "1", 1, 1], [1, 2.5, 1, 1]]) {
    assert.equal(normalizeSkillLevels(invalid), undefined);
  }
});

test("skill edits patch a single slot and explicit completion records expertise", () => {
  gamingStore.set(normalizePlanner({ commanders: [commander] }));
  setCommanderSkillLevel("ysg", 0, 5);
  setCommanderSkillLevel("ysg", 3, 0);
  setCommanderUsesGoldHeads("ysg", false);
  const saved = gamingStore.get();
  assert.deepEqual(saved.commanders[0].skillLevels, [5, 1, 1, 0]);
  assert.equal(saved.commanders[0].note, commander.note);
  assert.equal(saved.commanders[0].usesGoldHeads, false);
  setCommanderSkillLevel("ysg", 3, 0);
  setCommanderSkillLevel("ysg", 0, 0);
  setCommanderSkillLevel("ysg", 4, 5);
  assert.equal(gamingStore.get(), saved);

  maxCommander("ysg");
  const completed = gamingStore.get();
  assert.ok(completed.commanders[0].maxedAt !== null);
  assert.deepEqual(completed.commanders[0].skillLevels, [5, 5, 5, 5]);
  setCommanderSkillLevel("ysg", 0, 1);
  assert.equal(gamingStore.get(), completed);
});
