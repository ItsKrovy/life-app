import assert from "node:assert/strict";
import { test } from "node:test";
import { createWeatherStore } from "./weather-store";
import { WEATHER_REFRESH_MS, type Weather } from "./weather";

const weather: Weather = { observedAt: 1000, temperature: -7, feelsLike: -12, humidity: 50, wind: 18, code: 71, isDay: true, forecast: [] };

test("concurrent weather readers share the request and fresh readings survive remounts", async () => {
  let calls = 0;
  let finish!: (value: Weather) => void;
  const store = createWeatherStore(() => { calls++; return new Promise(resolve => { finish = resolve; }); }, () => 1000);
  const first = store.refresh();
  const second = store.refresh(true);
  assert.equal(first, second);
  assert.equal(calls, 1);
  finish(weather);
  await first;
  await store.refresh();
  assert.equal(calls, 1);
  assert.equal(store.get().data, weather);
  assert.equal(store.getServer().data, null);
});

test("weather refresh respects freshness, retains data during failure, and recovers on retry", async () => {
  let calls = 0, now = 1000, fail = false;
  const store = createWeatherStore(async () => {
    calls++;
    if (fail) throw new Error("Offline");
    return weather;
  }, () => now);
  await store.refresh();
  now += WEATHER_REFRESH_MS - 1;
  await store.refresh();
  assert.equal(calls, 1);
  now++;
  fail = true;
  await store.refresh();
  assert.equal(calls, 2);
  assert.equal(store.get().data, weather);
  assert.equal(store.get().error, true);
  assert.equal(store.get().loading, false);
  fail = false;
  await store.refresh(true);
  assert.equal(calls, 3);
  assert.equal(store.get().error, false);
});
