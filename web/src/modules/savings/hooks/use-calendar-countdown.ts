"use client";

import { useEffect, useMemo, useState } from "react";
import {
  calculateCalendarCountdown,
  todayInTimeZone,
} from "@/modules/savings/lib/calendar-countdown";

const FALLBACK_TIME_ZONE = "Asia/Ulaanbaatar";

function safeToday(timeZone: string, now = new Date()): string {
  try {
    return todayInTimeZone(timeZone, now);
  } catch {
    return todayInTimeZone(FALLBACK_TIME_ZONE, now);
  }
}

function millisecondsUntilDateChanges(timeZone: string): number {
  const now = Date.now();
  const today = safeToday(timeZone, new Date(now));
  let low = now + 1;
  let high = now + 30 * 60 * 60 * 1000;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (safeToday(timeZone, new Date(middle)) === today) low = middle + 1;
    else high = middle;
  }

  return Math.max(1_000, low - now + 50);
}

export function useCalendarCountdown(
  birthday: string,
  targetAge: number,
  timeZone: string,
) {
  const [today, setToday] = useState(() => safeToday(timeZone));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      setToday(safeToday(timeZone));
      timer = setTimeout(refresh, millisecondsUntilDateChanges(timeZone));
    };
    refresh();
    return () => clearTimeout(timer);
  }, [timeZone]);

  return useMemo(
    () => calculateCalendarCountdown(today, birthday, targetAge),
    [birthday, targetAge, today],
  );
}
