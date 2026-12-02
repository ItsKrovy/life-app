export const PAUSE_SECONDS = 5 * 60;
export const PAUSE_LABEL = "Бооцоо тавимаар байна";

export const pauseActions = {
  walk: "Утсаа тавиад түр алхъя.",
  breathe: "Хэдэн удаа алгуур амьсгалъя.",
  talk: "Итгэдэг хүнтэйгээ холбогдъё.",
} as const;

export type PauseAction = keyof typeof pauseActions;
export type PauseCheckIn = { at: number; bet: boolean };

type PausePreferences = { action: PauseAction; contact: string; quiet: boolean };
const defaults: PausePreferences = { action: "walk", contact: "", quiet: false };
const settingsKey = "life:bet-pause-settings-v1";
const checkInsKey = "life:bet-pause-check-ins-v1";
const changeEvent = "life:bet-pause-settings";
const twoWeeks = 14 * 24 * 60 * 60 * 1000;

export function pauseContact(value: string): string {
  const number = value.replace(/[\s()-]/g, "");
  return /^\+?[0-9]{6,15}$/.test(number) ? number : "";
}

export function loadPausePreferences(): PausePreferences {
  try {
    const value = JSON.parse(localStorage.getItem(settingsKey) ?? "null");
    if (value && Object.hasOwn(pauseActions, value.action)) {
      return { action: value.action, contact: typeof value.contact === "string" ? pauseContact(value.contact) : "", quiet: value.quiet === true };
    }
  } catch {
    // The pause is usable in a private window or with storage blocked.
  }
  return defaults;
}

export function savePausePreferences(preferences: PausePreferences) {
  try {
    localStorage.setItem(settingsKey, JSON.stringify(preferences));
    window.dispatchEvent(new Event(changeEvent));
  } catch {
    // The current session still uses the selected action.
  }
}

export function subscribePausePreferences(notify: () => void) {
  window.addEventListener(changeEvent, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(changeEvent, notify);
    window.removeEventListener("storage", notify);
  };
}

export function quietBetting() { return loadPausePreferences().quiet; }
export function serverQuietBetting() { return false; }

export function loadPauseCheckIns(now = Date.now()): PauseCheckIn[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(checkInsKey) ?? "null");
    if (Array.isArray(rows)) {
      return rows.filter((row): row is PauseCheckIn => Number.isFinite(row?.at)
        && row.at >= now - twoWeeks && row.at <= now && typeof row.bet === "boolean");
    }
  } catch {
    // Optional check-ins are device-local only.
  }
  return [];
}

export function recordPauseCheckIn(bet: boolean): PauseCheckIn[] | null {
  const rows = [...loadPauseCheckIns(), { at: Date.now(), bet }];
  try {
    localStorage.setItem(checkInsKey, JSON.stringify(rows));
    return rows;
  } catch {
    return null;
  }
}

export function clearPauseCheckIns() {
  try {
    localStorage.removeItem(checkInsKey);
    return true;
  } catch {
    return false;
  }
}
