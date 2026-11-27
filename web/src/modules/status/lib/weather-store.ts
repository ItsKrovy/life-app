import { parseWeather, WEATHER_REFRESH_MS, WEATHER_URL, type Weather } from "./weather";

type WeatherState = { data: Weather | null; loading: boolean; error: boolean };
const initialState: WeatherState = { data: null, loading: true, error: false };

async function loadWeather() {
  const response = await fetch(WEATHER_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Цаг агаарын нөхцөл байдал байхгүй");
  return parseWeather(await response.json());
}

// Keep public readings and in-flight requests across navigation and React remounts.
export function createWeatherStore(load = loadWeather, now = Date.now) {
  let state = initialState;
  let pending: Promise<void> | null = null;
  let lastAttempt: number | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: WeatherState) => { state = next; listeners.forEach(listener => listener()); };
  function refresh(force = false): Promise<void> {
    if (pending) return pending;
    if (!force && lastAttempt !== null && now() - lastAttempt < WEATHER_REFRESH_MS) return Promise.resolve();
    lastAttempt = now();
    publish({ ...state, loading: true });
    pending = load()
      .then(data => publish({ data, loading: false, error: false }))
      .catch(() => publish({ ...state, loading: false, error: true }))
      .finally(() => { pending = null; });
    return pending;
  }
  return {
    get: () => state,
    getServer: () => initialState,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
  };
}
