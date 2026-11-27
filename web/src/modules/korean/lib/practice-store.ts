import { defaultPractice, normalizePractice, type PracticeSheet } from "./practice";

export const PRACTICE_LOCAL_KEY = "life:korean-practice-v1";
const LEGACY_GRADES_KEY = "life:korean-grades-v1";
const storageError = "Хөтчийн хадгалалт ажиллахгүй байна. Хуудсаа нээлттэй байлгах эсвэл хариултаа хуулж аваарай.";
type PracticeSnapshot = { sheet: PracticeSheet; error: string | null; ready: boolean };
type PracticeStorage = Pick<Storage, "getItem" | "setItem">;

/** The scratch sheet stays in this browser and never joins document sync. */
export function createPracticeStore(
  getStorage: () => PracticeStorage | null = () => typeof window === "undefined" ? null : window.localStorage,
) {
  const serverSnapshot: PracticeSnapshot = { sheet: defaultPractice(), error: null, ready: false };
  const listeners = new Set<() => void>();
  let cached: PracticeSnapshot | null = null;

  function get(): PracticeSnapshot {
    if (cached) return cached;
    let sheet = defaultPractice();
    let error: string | null = null;
    try {
      const storage = getStorage();
      if (!storage) return serverSnapshot;
      const saved = storage.getItem(PRACTICE_LOCAL_KEY);
      if (saved !== null) {
        sheet = normalizePractice(JSON.parse(saved));
      } else {
        // Preserve the old cached worksheet before grades hydration replaces it.
        const legacy = JSON.parse(storage.getItem(LEGACY_GRADES_KEY) ?? "null");
        const data = legacy?.data ?? legacy;
        if (data && typeof data === "object" && "practice" in data) {
          sheet = normalizePractice(data.practice);
          storage.setItem(PRACTICE_LOCAL_KEY, JSON.stringify(sheet));
        }
      }
    } catch {
      error = storageError;
    }
    return cached = { sheet, error, ready: true };
  }

  return {
    get,
    getServer: () => serverSnapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: PracticeSheet | ((previous: PracticeSheet) => PracticeSheet)) {
      const previous = get().sheet;
      const sheet = normalizePractice(typeof next === "function" ? next(previous) : next);
      let error: string | null = null;
      try {
        const storage = getStorage();
        if (!storage) return serverSnapshot;
        storage.setItem(PRACTICE_LOCAL_KEY, JSON.stringify(sheet));
      } catch {
        error = storageError;
      }
      cached = { sheet, error, ready: true };
      listeners.forEach(listener => listener());
      return cached;
    },
  };
}

export const koreanPracticeStore = createPracticeStore();
