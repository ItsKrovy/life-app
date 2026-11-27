import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { RevisionConflict } from "@/lib/coordinator-client";
import { catalog, type CatalogQuery } from "./tmdb.server";
import { changeMovies } from "./service.server";
import type { MovieData } from "./types";

export const fetchMovieCatalog = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: CatalogQuery) => input)
  .handler(({ data }) => catalog(data));

export const saveMovies = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { expected: string; value: MovieData }) => {
    if (!input || typeof input.expected !== "string" || !input.value || JSON.stringify(input.value).length > 1_000_000) throw new Error("Байцаах жагсаалт хүчингүй.");
    return input;
  })
  .handler(async ({ data }) => {
    try {
      const value = await changeMovies(data.expected, { action: "replace", data: data.value });
      return { ok: true as const, value, updatedAt: value.updatedAt };
    } catch (error) {
      return { ok: false as const, conflict: error instanceof RevisionConflict, error: error instanceof RevisionConflict ? error.message : "Cannot save your watchlist. Please retry." };
    }
  });
