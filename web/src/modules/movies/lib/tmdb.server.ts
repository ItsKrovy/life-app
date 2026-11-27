import { imagePath, normalizeTitle, type Title, type Episode } from "./types";

export type CatalogQuery = { action: "search"; query: string } | { action: "details"; mediaType: "movie" | "tv"; id: number } | { action: "season"; id: number; season: number };
export type CatalogResult = { ok: true; titles?: Title[]; title?: Title; episodes?: Episode[] } | { ok: false; error: string };
const cache = new Map<string, { until: number; value: Record<string, unknown> }>();
const str = (v: unknown) => typeof v === "string" ? v : "";
const num = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : 0;
const rows = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(x => x && typeof x === "object") : [];
function title(v: Record<string, unknown>, mediaType: "movie" | "tv"): Title | null {
  return normalizeTitle({ id: v.id, mediaType, title: v.title ?? v.name, overview: v.overview,
    posterPath: v.poster_path, year: str(v.release_date ?? v.first_air_date).slice(0, 4), episodeCount: num(v.number_of_episodes),
    seasons: rows(v.seasons).map(s => ({ number: num(s.season_number), name: str(s.name), episodeCount: num(s.episode_count) })) });
}
async function request(path: string, query?: string): Promise<Record<string, unknown>> {
  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  const key = process.env.TMDB_API_KEY?.trim();
  if (!token && !key) throw new Error("Кино хайлтыг одоог хүртэл тохируулаагүй байна. Вэб серверийн орчинд TMDB_READ_ACCESS_TOKEN эсвэл TMDB_API_KEY нэмнэ үү.");
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set("language", "en-US");
  if (query) { url.searchParams.set("query", query); url.searchParams.set("include_adult", "false"); }
  const cacheKey = url.toString();
  const cached = cache.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.value;
  if (!token) url.searchParams.set("api_key", key!);
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(12000), redirect: "error" });
  if (!response.ok) throw new Error(response.status === 429 ? "Киноны өгөгдөл завгүй байна. Удахгүй дахин туршаарай." : response.status === 401 || response.status === 403 ? "Серверийн TMDB итгэмжлэлийг татгалзсан. Түүний конфигурацийг шалгаарай." : "Киноны мэдээлэл түр хугацаагаар ашиглагдахгүй байна. Та дахин туршаарай.");
  const value = await response.json() as Record<string, unknown>;
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  cache.set(cacheKey, { until: Date.now() + (query ? 60000 : 3600000), value });
  return value;
}
export async function catalog(input: CatalogQuery): Promise<CatalogResult> {
  try {
    if (!input || typeof input !== "object") return { ok: false, error: "Invalid movie request." };
    if (input.action === "search") {
      if (typeof input.query !== "string" || input.query.trim().length < 2 || input.query.length > 200) return { ok: false, error: "Enter between 2 and 200 characters." };
      const result = await request("search/multi", input.query.trim());
      return { ok: true, titles: rows(result.results).flatMap(v => {
        if (v.media_type !== "movie" && v.media_type !== "tv") return [];
        const mapped = title(v, v.media_type); return mapped ? [mapped] : [];
      }) };
    }
    if (!Number.isSafeInteger(input.id) || input.id < 1) return { ok: false, error: "Invalid title ID." };
    if (input.action === "details" && (input.mediaType === "movie" || input.mediaType === "tv")) {
      const mapped = title(await request(`${input.mediaType}/${input.id}`), input.mediaType);
      return mapped ? { ok: true, title: mapped } : { ok: false, error: "Title information is missing." };
    }
    if (input.action === "season" && Number.isSafeInteger(input.season) && input.season >= 0 && input.season <= 9999) {
      const data = await request(`tv/${input.id}/season/${input.season}`);
      return { ok: true, episodes: rows(data.episodes).map(e => ({ id: num(e.id), season: input.season, number: num(e.episode_number), name: str(e.name), overview: str(e.overview), stillPath: imagePath(e.still_path), airDate: str(e.air_date) })).filter(e => e.number > 0) };
    }
    return { ok: false, error: "Invalid movie request." };
  } catch (error) {
    return { ok: false, error: error instanceof Error && !["TimeoutError", "TypeError", "AbortError"].includes(error.name) ? error.message : "Cannot reach movie information. Please retry." };
  }
}
