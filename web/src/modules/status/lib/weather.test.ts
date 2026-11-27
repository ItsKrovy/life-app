import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWeather, temperatureLabel, weatherCondition, WEATHER_TIMEZONE, WEATHER_URL } from "./weather";

function response() {
  return {
    current: { time: 1792987200, temperature_2m: -7.4, apparent_temperature: -12.1, relative_humidity_2m: 63, wind_speed_10m: 18.2, weather_code: 71, is_day: 0 },
    daily: { time: [1792944000, 1793030400], weather_code: [71, 0], temperature_2m_max: [-2, 1], temperature_2m_min: [-12, -8], precipitation_probability_max: [70, 0] },
  };
}

test("weather retains negative temperatures and converts Unix seconds to absolute instants", () => {
  const result = parseWeather(response());
  assert.equal(result.temperature, -7.4);
  assert.equal(result.feelsLike, -12.1);
  assert.equal(result.isDay, false);
  assert.equal(result.observedAt, 1792987200000);
  assert.equal(new Date(result.forecast[0].at).toLocaleDateString("en-CA", { timeZone: WEATHER_TIMEZONE }), "2026-10-26");
  assert.equal(result.forecast[1].precipitation, 0);
  assert.equal(temperatureLabel(result.temperature), "-7°C");
  const url = new URL(WEATHER_URL);
  assert.equal(url.searchParams.get("timeformat"), "unixtime");
  assert.equal(url.searchParams.get("temperature_unit"), "celsius");
  assert.equal(url.searchParams.get("timezone"), WEATHER_TIMEZONE);
});

test("missing and non-numeric readings never turn into zero-degree weather", () => {
  for (const value of [null, undefined, "0", NaN, Infinity]) {
    const raw = response();
    assert.throws(() => parseWeather({ ...raw, current: { ...raw.current, temperature_2m: value } }), /Цаг агаарын бүрэн бус мэдээлэл/);
  }
  assert.throws(() => parseWeather(null), /Цаг агаарын бүрэн бус мэдээлэл/);
  assert.throws(() => parseWeather({ error: true }), /Цаг агаарын бүрэн бус мэдээлэл/);
  const raw = response();
  assert.throws(() => parseWeather({ ...raw, daily: { ...raw.daily, temperature_2m_min: [-12] } }), /Цаг агаарын бүрэн бус мэдээлэл/);
});

test("conditions distinguish snow, freezing rain, fog, thunderstorms and unknown codes", () => {
  for (const [code, kind] of [[0, "clear"], [2, "cloud"], [48, "fog"], [57, "rain"], [67, "rain"], [77, "snow"], [86, "snow"], [97, "storm"], [99, "storm"]] as const) {
    assert.equal(weatherCondition(code).kind, kind);
  }
  assert.equal(weatherCondition(999).label, "Цаг агаарын төлөв тодорхойгүй");
});
