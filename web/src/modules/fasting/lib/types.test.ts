import assert from "node:assert/strict";
import { test } from "node:test";
import fixtures from "../../../../../shared/fasting/fixtures.json";
import {
  activeSession,
  applyFastingAction,
  durationLabel,
  emptyFasting,
  historyDate,
  timing,
  validateFasting,
  validateFastingTransition,
} from "./types";
import { catalog, currentGuide, endingGuide } from "./content";
const now = Date.parse("2026-10-22T08:00:00Z"),
  at = "2026-10-22T08:00:00Z";
const start = (id = "session-one") => ({
  action: "start" as const,
  id,
  startedAt: "2026-10-21T12:00:00Z",
  plannedDurationSeconds: 57600,
  startTimeZone: "Asia/Ulaanbaatar",
});
for (const c of fixtures.cases)
  test(`shared timing: ${c.name}`, () => {
    const t = timing(c.session, Date.parse(c.now));
    assert.equal(t.elapsed, c.expected.elapsed);
    assert.equal(t.remaining, c.expected.remaining);
    assert.equal(t.goalReached, c.expected.goalReached);
    assert.equal(durationLabel(t.elapsed), c.expected.label);
    assert.equal(currentGuide(t.elapsed).id, c.expected.guideId);
  });
test("Marathon has no goal and can switch to or from a timed plan before being ended", () => {
  let d = applyFastingAction(
    emptyFasting(),
    { ...start(), plannedDurationSeconds: null },
    at,
    now,
  );
  const state = timing(d.sessions[0], now);
  assert.equal(state.elapsed, 72000);
  assert.equal(state.remaining, null);
  assert.equal(state.progress, null);
  assert.equal(state.plannedEnd, null);
  assert.equal(state.goalReached, false);
  d = applyFastingAction(
    d,
    { action: "update", id: "session-one", plannedDurationSeconds: 57600 },
    at,
    now,
  );
  assert.equal(timing(d.sessions[0], now).goalReached, true);
  d = applyFastingAction(
    d,
    { action: "update", id: "session-one", plannedDurationSeconds: null },
    at,
    now,
  );
  assert.equal(timing(d.sessions[0], now).goalReached, false);
  assert.equal(activeSession(d)?.plannedDurationSeconds, null);
  assert.throws(
    () => applyFastingAction(d, start("another-session"), at, now),
    /эхэлсэн|давхц/,
  );
  d = applyFastingAction(
    d,
    { action: "end", id: "session-one", endedAt: "2026-10-22T07:00:00Z" },
    at,
    now,
  );
  assert.equal(activeSession(d), undefined);
  assert.equal(timing(d.sessions[0], now + 86400000).elapsed, 68400);
  assert.equal(d.sessions[0].plannedDurationSeconds, null);
});
test("one active session, overlap validation, future actual times and finite durations", () => {
  const d = applyFastingAction(emptyFasting(), start(), at, now);
  assert.equal(activeSession(d)?.id, "session-one");
  assert.throws(
    () => applyFastingAction(d, start("session-two"), at, now),
    /эхэлсэн|давхц/,
  );
  for (const seconds of [0, -1, Infinity, NaN, 0.5])
    assert.throws(() =>
      applyFastingAction(
        emptyFasting(),
        { ...start(), plannedDurationSeconds: seconds },
        at,
        now,
      ),
    );
  assert.throws(
    () =>
      applyFastingAction(
        emptyFasting(),
        { ...start(), startedAt: "2026-10-22T08:01:00Z" },
        at,
        now,
      ),
    /Өнгөрсөн хугацаанд/,
  );
  assert.throws(
    () =>
      applyFastingAction(
        d,
        { action: "end", id: "session-one", endedAt: d.sessions[0].startedAt },
        at,
        now,
      ),
    /дуусах цаг/i,
  );
  assert.equal(d.sessions[0].endedAt, null); // Passing the goal is purely derived.
});
test("offline ending retains actual time; tombstones survive and restore validates overlap", () => {
  let d = applyFastingAction(emptyFasting(), start(), at, now);
  d = applyFastingAction(
    d,
    { action: "end", id: "session-one", endedAt: "2026-10-21T22:00:00Z" },
    at,
    now,
  );
  assert.equal(timing(d.sessions[0], now).elapsed, 36000);
  d = applyFastingAction(d, { action: "delete", id: "session-one" }, at, now);
  assert.ok(d.sessions[0].deletedAt);
  assert.throws(
    () => validateFastingTransition(d, emptyFasting()),
    /Устгасан бүртгэлийн тэмдэглэгээ/,
  );
  const restored = applyFastingAction(
    d,
    { action: "restore", id: "session-one" },
    at,
    now,
  );
  assert.equal(restored.sessions[0].endedAt, "2026-10-21T22:00:00Z");
  assert.equal(historyDate(restored.sessions[0]), "2026-10-21");
});
test("check-in IDs and scores validate; corrections cannot strand a check-in outside a session", () => {
  let d = applyFastingAction(emptyFasting(), start(), at, now);
  const c = {
    id: "check-one",
    at: "2026-10-21T18:00:00Z",
    hunger: 3,
    energy: 2,
    mood: "Okay",
  };
  d = applyFastingAction(
    d,
    { action: "check-in", id: "session-one", checkIn: c },
    at,
    now,
  );
  assert.throws(
    () =>
      applyFastingAction(
        d,
        { action: "check-in", id: "session-one", checkIn: c },
        at,
        now,
      ),
    /тэмдэглэл бүртгэгдсэн/,
  );
  assert.throws(
    () =>
      applyFastingAction(
        d,
        {
          action: "update",
          id: "session-one",
          startedAt: "2026-10-21T19:00:00Z",
        },
        at,
        now,
      ),
    /Санах хугацаа хүчингүй/,
  );
  assert.throws(() =>
    validateFasting(
      { ...d, settings: { ...d.settings, quietStart: "29:00" } },
      now,
    ),
  );
});
test("catalog is deterministic and all clinical cards have resolvable source metadata", () => {
  assert.ok(catalog.cards.length >= 30);
  assert.equal(
    new Set(catalog.cards.map((c) => c.id)).size,
    catalog.cards.length,
  );
  for (const card of catalog.cards) {
    for (const id of card.sourceIds)
      assert.ok(catalog.sources.find((s) => s.id === id));
    assert.ok(card.evidenceNote);
    if (card.kind === "safety") assert.ok(card.sourceIds.length);
  }
  assert.equal(currentGuide(999999999).id, "long-ending");
});

test("ending advice stays separate from timeline readings at extended durations", () => {
  assert.equal(endingGuide(86400 - 1).id, "meal");
  for (const seconds of [86400, 3 * 86400, 5 * 86400]) {
    const card = endingGuide(seconds);
    assert.equal(card.id, "extended-ending");
    assert.equal(card.kind, "safety");
    assert.ok(!catalog.timelineIds.includes(card.id));
  }
  assert.equal(endingGuide(5 * 86400 + 1).id, "long-ending");
  assert.notEqual(currentGuide(3 * 86400).id, endingGuide(3 * 86400).id);
});
