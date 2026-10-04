export const QUARTER_HOUR_MS = 15 * 60_000;
export function nextQuarterHour(now: number): number {
  return (Math.floor(now / QUARTER_HOUR_MS) + 1) * QUARTER_HOUR_MS;
}
export function isQuarterHourWindow(now: number): boolean {
  // Skip missed scheduled ticks; foreground sync handles device resume.
  return now % QUARTER_HOUR_MS < 60_000;
}
export function scheduleQuarterHours(callback: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const arm = () => {
    const now = Date.now();
    timer = setTimeout(() => {
      if (stopped) return;
      if (isQuarterHourWindow(Date.now())) callback();
      arm();
    }, nextQuarterHour(now) - now);
  };
  arm();
  return () => { stopped = true; clearTimeout(timer); };
}
