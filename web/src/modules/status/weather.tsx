import { Link } from "@tanstack/react-router";
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Moon, RefreshCw, Sun, Wind } from "lucide-react";
import { DataLoading } from "@/components/ui/data-loading";
import { temperatureLabel, weatherCondition, WEATHER_LOCATION, WEATHER_TIMEZONE } from "./lib/weather";
import { useWeather } from "./use-weather";

function WeatherIcon({ code, isDay = true, size = 20 }: { code: number; isDay?: boolean; size?: number }) {
  const kind = weatherCondition(code).kind;
  const Icon = kind === "clear" ? (isDay ? Sun : Moon) : kind === "rain" ? CloudRain : kind === "snow" ? CloudSnow
    : kind === "storm" ? CloudLightning : kind === "fog" ? CloudFog : code === 2 ? CloudSun : Cloud;
  return <Icon size={size} aria-hidden="true" />;
}

export function WeatherIndicator() {
  const { data, loading, error } = useWeather();
  const condition = data ? weatherCondition(data.code).label : "";
  const today = data?.forecast[0];
  const details = data ? [
    `${WEATHER_LOCATION} · ${condition}`,
    `Feels like now: ${temperatureLabel(data.feelsLike)}`,
    `Reported now: ${temperatureLabel(data.temperature)}`,
    ...(today ? [`Today’s high: ${temperatureLabel(today.high)}`, `Today’s low: ${temperatureLabel(today.low)}`] : []),
    `${error ? "Last reading" : "Updated"}: ${new Date(data.observedAt).toLocaleString(undefined, { timeZone: WEATHER_TIMEZONE })}`,
  ].join("\n") : "Open weather";
  return <Link to="/$module/$" params={{ module: "status", _splat: "weather" }} className={`weather-indicator${error ? " weather-stale" : ""}`}
    aria-label={data ? `Weather in ${WEATHER_LOCATION}: feels like ${temperatureLabel(data.feelsLike)}${today ? `, today’s low ${temperatureLabel(today.low)}` : ""}, ${condition}${error ? ", last reading" : ""}` : loading ? "Loading weather" : "Weather unavailable, open to retry"}
    title={details}>
    {data ? <WeatherIcon code={data.code} isDay={data.isDay} size={15} /> : <CloudSun size={15} aria-hidden="true" />}
    <span>{data ? `${temperatureLabel(data.feelsLike)}${today ? ` · Low ${temperatureLabel(today.low)}` : ""}${error ? " · last reading" : ""}` : loading ? "Loading weather…" : "Weather unavailable"}</span>
  </Link>;
}

export function WeatherStatus() {
  const { data, loading, error, refresh } = useWeather();
  return <section className="max-w-4xl space-y-5" aria-labelledby="weather-heading" aria-busy={loading}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="weather-heading" className="text-xl font-semibold">Weather in {WEATHER_LOCATION}</h2><p className="mt-1 text-sm text-[var(--muted-foreground)]">Local forecast · Celsius</p></div>
      <button type="button" className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-50" onClick={refresh} disabled={loading}>
        <RefreshCw size={15} className={loading ? "animate-spin" : ""} aria-hidden="true" />{loading ? "Refreshing…" : "Refresh weather"}
      </button>
    </div>
    {error && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">{data
      ? "Weather couldn’t refresh. Showing the last reading; try refreshing again."
      : "Weather is unavailable. Check your connection and try refreshing again."}</p>}
    {!data && loading && <DataLoading label="Loading weather…" />}
    {data && <>
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-7">
        <div className="flex items-center gap-5">
          <div className="text-[var(--accent-foreground)]"><WeatherIcon code={data.code} isDay={data.isDay} size={46} /></div>
          <div><p className="text-4xl font-semibold tracking-tight tabular-nums">{temperatureLabel(data.temperature)}</p>
            <p className="mt-2 text-[var(--muted-foreground)]">{weatherCondition(data.code).label}</p></div>
        </div>
        <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-[var(--border)] pt-5 sm:grid-cols-3">
          <div><dt className="text-sm text-[var(--muted-foreground)]">Feels like</dt><dd className="mt-1 text-lg font-medium">{temperatureLabel(data.feelsLike)}</dd></div>
          <div><dt className="flex items-center gap-1.5 text-sm text-[var(--muted-foreground)]"><Wind size={15} aria-hidden="true" />Wind</dt><dd className="mt-1 text-lg font-medium">{Math.round(data.wind)} km/h</dd></div>
          <div><dt className="flex items-center gap-1.5 text-sm text-[var(--muted-foreground)]"><Droplets size={15} aria-hidden="true" />Humidity</dt><dd className="mt-1 text-lg font-medium">{Math.round(data.humidity)}%</dd></div>
        </dl>
        <p className="mt-5 text-xs text-[var(--muted-foreground)]">{error ? "Last reading" : "Updated"} · {new Date(data.observedAt).toLocaleString(undefined, { timeZone: WEATHER_TIMEZONE })} (Ulaanbaatar)</p>
      </div>
      <section aria-labelledby="forecast-heading" className="space-y-3">
        <h3 id="forecast-heading" className="font-semibold">Five-day forecast</h3>
        <ol className="grid gap-3 sm:grid-cols-5">
          {data.forecast.map(day => <li key={day.at} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 sm:flex-col sm:text-center">
            <p className="text-sm font-medium">{new Date(day.at).toLocaleDateString(undefined, { timeZone: WEATHER_TIMEZONE, weekday: "short", day: "numeric" })}</p>
            <div className="flex min-w-0 items-center gap-2 sm:flex-col"><WeatherIcon code={day.code} /><span className="text-xs text-[var(--muted-foreground)]">{weatherCondition(day.code).label}</span></div>
            <div className="shrink-0 text-right sm:text-center"><p className="text-sm tabular-nums">{temperatureLabel(day.high)} <span className="text-[var(--muted-foreground)]">/ {temperatureLabel(day.low)}</span></p>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">{day.precipitation}% precip.</p></div>
          </li>)}
        </ol>
      </section>
    </>}
    <p className="text-xs text-[var(--muted-foreground)]">Weather data by <a className="underline underline-offset-2" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>. Refreshes every 15 minutes while this app is visible.</p>
  </section>;
}
