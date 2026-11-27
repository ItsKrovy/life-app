import { test } from "node:test";
import assert from "node:assert/strict";
import { catalog } from "./tmdb.server";
test("TMDB proxy validates requests, hides credentials and maps movie/TV/episode metadata", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN, key = process.env.TMDB_API_KEY;
  delete process.env.TMDB_READ_ACCESS_TOKEN; delete process.env.TMDB_API_KEY;
  try {
    assert.match(JSON.stringify(await catalog({ action: "search", query: "test" })), /тохируулаагүй/);
    process.env.TMDB_READ_ACCESS_TOKEN = "fixture-token";
    let requests = 0;
    globalThis.fetch = async (url, init) => {
      requests++;
      assert.equal(new URL(String(url)).hostname, "api.themoviedb.org");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture-token");
      if (String(url).includes("search/multi")) return Response.json({ results: [
        { media_type: "person", id: 1, name: "Person" },
        { media_type: "tv", id: 2, name: "Show", first_air_date: "2026-01-01", poster_path: null },
        { media_type: "movie", id: 3, title: "Film", release_date: "2025-04-01", poster_path: "/film.jpg" },
      ] });
      if (String(url).includes("/season/")) return Response.json({ episodes: [{ id: 21, episode_number: 1, name: "Pilot", overview: "Spoiler", air_date: "2026-01-01", still_path: null }] });
      return Response.json({ id: 2, name: "Үзүүлэг", number_of_episodes: 20, seasons: [{ season_number: 1, name: "Цаг үе 1", episode_count: 20 }] });
    };
    const search = await catalog({ action: "search", query: "film and show fixture" });
    assert.equal(search.ok, true);
    if (search.ok) { assert.equal(search.titles?.length, 2); assert.equal(search.titles?.[0].posterPath, ""); assert.equal(search.titles?.[1].year, "2025"); }
    const details = await catalog({ action: "details", id: 2, mediaType: "tv" });
    assert.equal(details.ok && details.title?.seasons[0].episodeCount, 20);
    const season = await catalog({ action: "season", id: 2, season: 1 });
    assert.equal(season.ok && season.episodes?.[0].number, 1);
    await catalog({ action: "search", query: "film and show fixture" });
    assert.equal(requests, 3, "repeat requests use a bounded metadata cache");
    assert.equal((await catalog({ action: "season", id: 2, season: -1 })).ok, false);
    assert.equal(requests, 3);
    assert.equal(JSON.stringify(search).includes("fixture-token"), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (token === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN; else process.env.TMDB_READ_ACCESS_TOKEN = token;
    if (key === undefined) delete process.env.TMDB_API_KEY; else process.env.TMDB_API_KEY = key;
  }
});
