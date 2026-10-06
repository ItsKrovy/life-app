import test from "node:test";
import assert from "node:assert/strict";
import { weekStart, validateGrade, normalizeGrades } from "./types";
test("weekly grades use Monday across months and years", () => {
  assert.equal(weekStart("2026-10-11"), "2026-10-05");
  assert.equal(weekStart("2026-01-01"), "2025-12-29");
  assert.throws(() => weekStart("2026-02-30"));
});
test("scores support zero and decimals and reject invalid ranges", () => {
  assert.equal(validateGrade({week:"2026-10-06",score:0,total:20,notes:""}).score,0);
  assert.equal(validateGrade({week:"2026-10-06",score:18.5,total:20,notes:""}).week,"2026-10-05");
  for (const [score,total] of [[-1,100],[101,100],[0,0],[NaN,100],[1,Infinity]]) assert.throws(() => validateGrade({week:"2026-10-06",score,total,notes:""}));
});
test("normalization deduplicates weeks and orders newest first", () => {
  const grades = normalizeGrades({grades:[{week:"2026-10-05",score:10,total:20,notes:""},{week:"2026-10-11",score:18,total:20,notes:""},{week:"2026-10-12",score:20,total:20,notes:""},null]}).grades;
  assert.equal(grades.length,2); assert.equal(grades[0].week,"2026-10-12"); assert.equal(grades[1].score,18);
});
