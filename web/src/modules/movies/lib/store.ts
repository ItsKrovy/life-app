import { createModuleStore, getDocumentStorageStatus } from "@/lib/module-store";
import { loadJsonBlob } from "@/lib/blob.functions";
import { saveMovies } from "./movies.functions";
import { emptyMovies, normalizeMovies, type MovieData } from "./types";

let expected = "";
export const movieStore = createModuleStore<MovieData>({
  id: "movies", title: "Movie Tracking", blobPath: "movies/data.json", localKey: "life:movies-v1",
  defaultValue: emptyMovies, normalize: normalizeMovies, getUpdatedAt: data => data.updatedAt,
  transport: {
    status: getDocumentStorageStatus,
    load: async () => {
      const result = await loadJsonBlob({ data: { pathname: "movies/data.json" } });
      if (!result.ok) return result;
      const data = normalizeMovies(result.envelope?.data);
      expected = data.updatedAt;
      return { ok: true, envelope: result.envelope ? { updatedAt: result.envelope.updatedAt, data } : null };
    },
    save: async value => {
      const result = await saveMovies({ data: { expected, value } });
      if (result.ok) expected = result.value.updatedAt;
      return result;
    },
  },
});
