import test from "node:test";
import assert from "node:assert/strict";
import { createPracticeStore, PRACTICE_LOCAL_KEY } from "./practice-store";
import { defaultPractice } from "./practice";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test("practice persists locally across reloads without changing the grades cache", () => {
  const storage = memoryStorage();
  const grades = JSON.stringify({ updatedAt: "", grades: [] });
  storage.setItem("life:korean-grades-v1", grades);
  const store = createPracticeStore(() => storage);
  store.set({ exercises: [{ number: 7, prompt: "Before taking the bus, buy bread.", answer: "버스를 타기 전에 빵을 사세요.", checkedParts: [0] }] });
  const reloaded = createPracticeStore(() => storage);
  assert.deepEqual(reloaded.get().sheet, store.get().sheet);
  assert.deepEqual(reloaded.get().sheet.exercises[0].checkedParts, [0]);
  assert.equal(reloaded.get().ready, true);
  assert.equal(reloaded.getServer().ready, false);
  assert.equal(storage.getItem("life:korean-grades-v1"), grades);
});

test("cached legacy sheets migrate before grade refreshes and never replace an existing local sheet", () => {
  for (const enveloped of [false, true]) {
    const storage = memoryStorage();
    const practice = { exercises: [{ number: 5, prompt: "I need money.", answer: "돈이 필요해요" }] };
    const grades = { updatedAt: "2026-10-27", grades: [], practice };
    storage.setItem("life:korean-grades-v1", JSON.stringify(enveloped ? { data: grades } : grades));
    const store = createPracticeStore(() => storage);
    assert.deepEqual(store.get().sheet, practice);
    assert.deepEqual(JSON.parse(storage.getItem(PRACTICE_LOCAL_KEY)!), practice);
    storage.setItem("life:korean-grades-v1", JSON.stringify({ updatedAt: "2026-10-28", grades: [] }));
    assert.deepEqual(createPracticeStore(() => storage).get().sheet, practice);
    storage.setItem("life:korean-grades-v1", JSON.stringify(grades));
    store.set({ exercises: [] });
    assert.deepEqual(createPracticeStore(() => storage).get().sheet.exercises, []);
  }
});

test("storage failures keep practice usable in memory and report that saving failed", () => {
  const storage = memoryStorage();
  const store = createPracticeStore(() => storage);
  const write = storage.setItem;
  storage.setItem = () => { throw new Error("Quota exceeded"); };
  const practice = { exercises: [{ number: 1, prompt: "First", answer: "첫 번째" }] };
  store.set(practice);
  assert.deepEqual(store.get().sheet, practice);
  assert.match(store.get().error!, /storage is unavailable/);
  storage.setItem = write;
  store.set(previous => ({ ...previous, exercises: [...previous.exercises, { number: 2, prompt: "Second", answer: "두 번째" }] }));
  assert.equal(store.get().error, null);
  assert.deepEqual(createPracticeStore(() => storage).get().sheet, store.get().sheet);
});

test("server snapshots are stable and corrupt browser data does not break editing", () => {
  const server = createPracticeStore(() => null);
  assert.equal(server.get(), server.getServer());
  assert.equal(server.get().ready, false);
  assert.equal(server.getServer(), server.getServer());
  const storage = memoryStorage();
  storage.setItem(PRACTICE_LOCAL_KEY, "invalid JSON");
  const store = createPracticeStore(() => storage);
  assert.deepEqual(store.get().sheet, defaultPractice());
  assert.ok(store.get().error);
  store.set({ exercises: [] });
  assert.equal(store.get().error, null);
});
