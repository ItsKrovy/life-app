export const watchStatuses = ["planning", "watching", "paused", "dropped", "completed"] as const;
export type WatchStatus = typeof watchStatuses[number];
export const watchLabels: Record<WatchStatus, string> = {
  planning: "Үзэхээр төлөвлөсөн", watching: "Үзэж байгаа", paused: "Түр зогсоосон",
  dropped: "Цааш үзэхгүй", completed: "Үзэж дууссан",
};
export type MediaType = "movie" | "tv";
export type EpisodeStatus = "watched" | "skipped";
export const episodeLabels: Record<EpisodeStatus | "unwatched", string> = {
  watched: "Үзсэн", skipped: "Алгассан", unwatched: "Үзээгүй",
};
export type Season = { number: number; name: string; episodeCount: number };
export type Title = {
  id: number; mediaType: MediaType; title: string; overview: string;
  posterPath: string; year: string; seasons: Season[]; episodeCount: number;
};
export type Episode = { id: number; season: number; number: number; name: string; overview: string; stillPath: string; airDate: string };
export type WatchItem = Title & {
  status: WatchStatus; notes: string; addedAt: string;
  episodes: Record<string, EpisodeStatus>; currentSeason: number;
};
export type MovieData = { updatedAt: string; items: WatchItem[] };
export const emptyMovies = (): MovieData => ({ updatedAt: "", items: [] });
export const titleKey = (title: Pick<Title, "mediaType" | "id">) => `${title.mediaType}:${title.id}`;
export const episodeKey = (season: number, episode: number) => `${season}:${episode}`;
const record = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const text = (v: unknown, max = 2000) => typeof v === "string" ? v.slice(0, max) : "";
const integer = (v: unknown, fallback = 0) => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : fallback;
export const imagePath = (v: unknown) => typeof v === "string" && /^\/[a-zA-Z0-9_.-]+$/.test(v) ? v : "";
export const posterUrl = (path: string) => imagePath(path) ? `https://image.tmdb.org/t/p/w342${path}` : "";
export function normalizeTitle(value: unknown): Title | null {
  const v = record(value);
  if (!integer(v.id) || !["movie", "tv"].includes(String(v.mediaType)) || !text(v.title).trim()) return null;
  return { id: integer(v.id), mediaType: v.mediaType as MediaType, title: text(v.title, 300), overview: text(v.overview, 5000),
    posterPath: imagePath(v.posterPath), year: text(v.year, 4), episodeCount: integer(v.episodeCount),
    seasons: Array.isArray(v.seasons) ? v.seasons.slice(0, 200).map(s => { const x = record(s); return { number: integer(x.number), name: text(x.name, 200), episodeCount: integer(x.episodeCount) }; }) : [] };
}
export function normalizeMovies(value: unknown): MovieData {
  const v = record(value);
  const seen = new Set<string>();
  const items: WatchItem[] = [];
  for (const raw of Array.isArray(v.items) ? v.items.slice(0, 500) : []) {
    const item = record(raw), title = normalizeTitle(item);
    if (!title || seen.has(titleKey(title))) continue;
    seen.add(titleKey(title));
    const episodes: Record<string, EpisodeStatus> = {};
    for (const [key, status] of Object.entries(record(item.episodes)).slice(0, 20000)) {
      if (/^\d{1,4}:\d{1,5}$/.test(key) && (status === "watched" || status === "skipped")) episodes[key] = status;
    }
    items.push({ ...title, status: watchStatuses.includes(item.status as WatchStatus) ? item.status as WatchStatus : "planning",
      notes: text(item.notes), addedAt: text(item.addedAt, 40), episodes, currentSeason: integer(item.currentSeason, 1) });
  }
  return { updatedAt: text(v.updatedAt, 40), items };
}
export type MovieAction =
  | { action: "add"; title: Title }
  | { action: "remove"; key: string }
  | { action: "move"; key: string; direction: -1 | 1 }
  | { action: "update"; key: string; status?: WatchStatus; notes?: string; currentSeason?: number }
  | { action: "metadata"; title: Title }
  | { action: "episode"; key: string; season: number; episode: number; status: EpisodeStatus | "unwatched"; through?: boolean };
export function applyMovieAction(data: MovieData, action: MovieAction, now = new Date().toISOString()): MovieData {
  const next = normalizeMovies(data);
  if (action.action === "add") {
    const title = normalizeTitle(action.title);
    if (!title) throw new Error("Ажилгүй цол.");
    if (next.items.some(i => titleKey(i) === titleKey(title))) return data;
    if (next.items.length >= 500) throw new Error("Таны үзэх жагсаалт дүүрсэн (500 нэр).");
    next.items.push({ ...title, status: "planning", notes: "", addedAt: now, episodes: {}, currentSeason: title.seasons.find(s => s.number > 0)?.number ?? 1 });
  } else {
    const key = action.action === "metadata" ? titleKey(action.title) : action.key;
    const index = next.items.findIndex(i => titleKey(i) === key);
    if (index < 0) throw new Error("Нарийн бичгийн нэр байхгүй болсон. Үзэх жагсаалтаа шинэчлээрэй.");
    const item = next.items[index];
    if (action.action === "remove") next.items.splice(index, 1);
    else if (action.action === "move") {
      if (action.direction !== -1 && action.direction !== 1) throw new Error("Алдаагүй чиглэл.");
      const target = index + action.direction;
      if (target < 0 || target >= next.items.length) return data;
      [next.items[index], next.items[target]] = [next.items[target], next.items[index]];
    } else if (action.action === "metadata") {
      const title = normalizeTitle(action.title);
      if (!title) throw new Error("Ажилгүй цол.");
      Object.assign(item, title);
    } else if (action.action === "update") {
      if (action.status !== undefined) {
        if (!watchStatuses.includes(action.status)) throw new Error("Үзэлтийн төлөв буруу байна.");
        item.status = action.status;
      }
      if (action.notes !== undefined) {
        if (typeof action.notes !== "string" || action.notes.length > 2000) throw new Error("Санамж бичгүүд хамгийн ихдээ 2000 тэмдэгт байх ёстой.");
        item.notes = action.notes;
      }
      if (action.currentSeason !== undefined) {
        if (!Number.isSafeInteger(action.currentSeason) || action.currentSeason < 0 || action.currentSeason > 9999) throw new Error("Хувьцаагүй улирал.");
        item.currentSeason = action.currentSeason;
      }
    } else if (action.action === "episode") {
      if (item.mediaType !== "tv" || !Number.isSafeInteger(action.season) || action.season < 0 || action.season > 9999 ||
        !Number.isSafeInteger(action.episode) || action.episode < 1 || action.episode > 10000 || !["watched", "skipped", "unwatched"].includes(action.status)) throw new Error("Гэмтэлтэй анги.");
      for (let n = action.through ? 1 : action.episode; n <= action.episode; n++) {
        const key = episodeKey(action.season, n);
        if (action.status === "unwatched") delete item.episodes[key];
        else if (!action.through || item.episodes[key] !== "skipped") item.episodes[key] = action.status;
      }
      item.currentSeason = action.season;
      if (item.status === "planning") item.status = "watching";
    } else throw new Error("Гэмт үйлдэл.");
  }
  next.updatedAt = now;
  return next;
}
