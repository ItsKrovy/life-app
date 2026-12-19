export const THEME_KEY = "life-v2-theme";

export type Theme = "dark" | "light";

const listeners = new Set<() => void>();
let cached: Theme | null = null;

function readTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function getThemeSnapshot(): Theme {
  if (cached) return cached;
  cached = readTheme();
  return cached;
}

export function getServerThemeSnapshot(): Theme {
  return "dark";
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setTheme(theme: Theme): void {
  cached = theme;
  if (typeof window !== "undefined") {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* Keep the in-memory choice. */ }
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
  }
  listeners.forEach((l) => l());
}

export function toggleTheme(): void {
  setTheme(getThemeSnapshot() === "dark" ? "light" : "dark");
}

/** Apply stored theme to <html> (call once on client) */
export function applyThemeToDom(): void {
  const theme = getThemeSnapshot();
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.classList.toggle("light", theme === "light");
}
