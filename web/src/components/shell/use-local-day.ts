import { useSyncExternalStore } from "react";
import { startOfDay } from "date-fns";

// SSR cannot know the browser's local calendar. Only a day change invalidates the totals.
const serverDay = () => null;
const localDay = () => startOfDay(new Date()).getTime();
function subscribe(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("pageshow", onChange);
  };
}
export function useLocalDay() {
  return useSyncExternalStore(subscribe, localDay, serverDay);
}
