import { useEffect, useSyncExternalStore } from "react";
import { WEATHER_REFRESH_MS } from "./lib/weather";
import { createWeatherStore } from "./lib/weather-store";

const weatherStore = createWeatherStore();
const refresh = () => { void weatherStore.refresh(true); };

export function WeatherSync() {
  useEffect(() => {
    const resume = () => { if (!document.hidden) void weatherStore.refresh(); };
    const reconnect = () => { if (!document.hidden) refresh(); };
    resume();
    // Forecasts have no Pusher source. Only this public API is refreshed on a timer.
    const timer = window.setInterval(resume, WEATHER_REFRESH_MS);
    window.addEventListener("focus", resume);
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  return null;
}

export function useWeather() {
  const state = useSyncExternalStore(weatherStore.subscribe, weatherStore.get, weatherStore.getServer);
  return { ...state, refresh };
}
