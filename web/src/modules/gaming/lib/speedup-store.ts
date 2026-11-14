import { gamingStore } from "./store";
import { SPEEDUP_TYPES, type SpeedupAmounts } from "./speedups";

export function saveSpeedupSnapshot(minutes: SpeedupAmounts, capturedAt = Date.now(), spending = false): string | undefined {
  if (!SPEEDUP_TYPES.every(({ id }) => Number.isSafeInteger(minutes[id]) && minutes[id] >= 0)) {
    return "Enter a whole number of minutes for all five speedup types.";
  }
  if (capturedAt < 0 || capturedAt > Date.now() || !Number.isFinite(new Date(capturedAt).getTime())) {
    return "Enter a valid snapshot time.";
  }
  const snapshot = { id: crypto.randomUUID(), capturedAt, minutes: { ...minutes }, ...(spending ? { spending: true } : {}) };
  gamingStore.set(data => ({ ...data, updatedAt: new Date().toISOString(),
    speedups: [snapshot, ...(data.speedups ?? [])].sort((a, b) => b.capturedAt - a.capturedAt) }));
}

export function setSpeedupSnapshotSpending(id: string, spending: boolean) {
  gamingStore.set(data => {
    if (!(data.speedups ?? []).some(snapshot => snapshot.id === id && !!snapshot.spending !== spending)) return data;
    return { ...data, updatedAt: new Date().toISOString(), speedups: data.speedups!.map(snapshot => {
      if (snapshot.id !== id) return snapshot;
      const updated = { ...snapshot };
      if (spending) updated.spending = true;
      else delete updated.spending;
      return updated;
    }) };
  });
}

export function removeSpeedupSnapshot(id: string) {
  gamingStore.set(data => {
    if (!(data.speedups ?? []).some(snapshot => snapshot.id === id)) return data;
    return { ...data, updatedAt: new Date().toISOString(), speedups: data.speedups!.filter(snapshot => snapshot.id !== id) };
  });
}
