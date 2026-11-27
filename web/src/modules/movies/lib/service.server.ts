import { loadDocumentState, modifyDocument } from "@/lib/db/storage";
import { RevisionConflict } from "@/lib/coordinator-client";
import { applyMovieAction, emptyMovies, normalizeMovies, type MovieAction, type MovieData } from "./types";
import { catalog, type CatalogQuery } from "./tmdb.server";

export const MOVIES_PATH = "movies/data.json";
function unpack(row: { payload: unknown; deleted?: boolean } | null): MovieData {
  if (!row || row.deleted) return emptyMovies();
  return normalizeMovies((row.payload as { data?: unknown })?.data);
}
export const readMovies = async () => unpack(await loadDocumentState(MOVIES_PATH));
// Both clients check the document timestamp inside the storage transaction/CAS
// retry. A stale client must refresh instead of silently replacing newer edits.
export async function changeMovies(expected: string, change: MovieAction | { action: "replace"; data: MovieData }): Promise<MovieData> {
  return modifyDocument(MOVIES_PATH, row => {
    const previous = unpack(row);
    if (previous.updatedAt !== expected) throw new RevisionConflict();
    const data = change.action === "replace" ? normalizeMovies(change.data) : applyMovieAction(previous, change,
      new Date(Math.max(Date.now(), (Date.parse(previous.updatedAt) || 0) + 1)).toISOString());
    if (!data.updatedAt || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error("Санах жагсаалтын хугацааны тамга хүчингүй.");
    if (JSON.stringify(data).length > 1_000_000) throw new Error("Санах жагсаалт хэт том байна.");
    return { save: { payload: { updatedAt: data.updatedAt, data }, updatedAt: new Date(data.updatedAt) }, value: data };
  });
}

export async function handleMoviesMobile(request: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  // /api/kotlin authenticates MOBILE_SECRET before dispatching here.
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  let input: Record<string, unknown>;
  try {
    const body = await request.text();
    if (body.length > 16000) return reply({ ok: false, error: "Request too large." }, 413);
    input = JSON.parse(body);
    if (!input || typeof input !== "object") throw new Error();
  } catch { return reply({ ok: false, error: "Invalid JSON." }, 400); }
  if (["search", "details", "season"].includes(String(input.action))) {
    const result = await catalog(input as CatalogQuery);
    return reply(result, result.ok ? 200 : 400);
  }
  try {
    if (input.action === "read") return reply({ ok: true, data: await readMovies() });
    if (typeof input.updatedAt !== "string" || !["add", "remove", "move", "update", "metadata", "episode"].includes(String(input.action))) return reply({ ok: false, error: "Invalid watchlist operation." }, 400);
    return reply({ ok: true, data: await changeMovies(input.updatedAt, input as MovieAction) });
  } catch (error) {
    return reply({ ok: false, error: error instanceof RevisionConflict ? "Your watchlist changed on another device. Refresh before retrying." : "Unable to save the watchlist. Refresh and retry." }, error instanceof RevisionConflict ? 409 : 503);
  }
}
