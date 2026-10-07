import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMovieAction, emptyMovies, normalizeMovies, posterUrl, type Title } from "./types";
const show: Title = { id: 10, mediaType: "tv", title: "A series", overview: "Synopsis", posterPath: "/poster.jpg", year: "2026", seasons: [{ number: 1, name: "Season 1", episodeCount: 5 }], episodeCount: 5 };
const added = () => applyMovieAction(emptyMovies(), { action: "add", title: show }, "2026-10-07T12:00:00.000Z");
test("titles deduplicate by media type and ID, and queue reordering preserves progress", () => {
  let data = added();
  data = applyMovieAction(data, { action: "add", title: show });
  assert.equal(data.items.length, 1);
  data = applyMovieAction(data, { action: "add", title: { ...show, mediaType: "movie" } });
  data = applyMovieAction(data, { action: "episode", key: "tv:10", season: 1, episode: 2, status: "skipped" });
  data = applyMovieAction(data, { action: "move", key: "tv:10", direction: 1 });
  assert.equal(data.items[1].mediaType, "tv");
  assert.equal(data.items[1].episodes["1:2"], "skipped");
});
test("mark-through affects only this season, preserves skips, and can be undone", () => {
  let data = added();
  data = applyMovieAction(data, { action: "episode", key: "tv:10", season: 1, episode: 2, status: "skipped" });
  data = applyMovieAction(data, { action: "episode", key: "tv:10", season: 1, episode: 4, status: "watched", through: true });
  assert.deepEqual(data.items[0].episodes, { "1:1": "watched", "1:2": "skipped", "1:3": "watched", "1:4": "watched" });
  assert.equal(data.items[0].status, "watching");
  data = applyMovieAction(data, { action: "episode", key: "tv:10", season: 1, episode: 2, status: "unwatched" });
  assert.equal(data.items[0].episodes["1:2"], undefined);
  assert.equal(data.items[0].episodes["1:3"], "watched");
});
test("refreshing metadata keeps notes, queue, selected season and viewing history", () => {
  let data = added();
  data = applyMovieAction(data, { action: "update", key: "tv:10", notes: "Stopped at 24:30", currentSeason: 2, status: "paused" });
  data = applyMovieAction(data, { action: "episode", key: "tv:10", season: 2, episode: 1, status: "watched" });
  const refreshed = applyMovieAction(data, { action: "metadata", title: { ...show, episodeCount: 12, overview: "Updated" } });
  assert.equal(refreshed.items[0].notes, "Stopped at 24:30");
  assert.equal(refreshed.items[0].status, "paused");
  assert.equal(refreshed.items[0].currentSeason, 2);
  assert.deepEqual(refreshed.items[0].episodes, data.items[0].episodes);
  assert.equal(refreshed.items[0].episodeCount, 12);
});
test("invalid episode operations and unsafe image paths are rejected", () => {
  assert.throws(() => applyMovieAction(added(), { action: "episode", key: "tv:10", season: -1, episode: 1, status: "watched" }));
  assert.throws(() => applyMovieAction(added(), { action: "episode", key: "tv:10", season: 1, episode: 100000, status: "watched" }));
  assert.equal(posterUrl("//evil.example/image"), "");
  assert.equal(posterUrl("/poster.jpg"), "https://image.tmdb.org/t/p/w342/poster.jpg");
  assert.deepEqual(normalizeMovies(null), emptyMovies());
  assert.deepEqual(normalizeMovies({ items: [{ ...show, episodes: { "__proto__": "watched", "1:1": "skipped", "1:2": "invalid" } }] }).items[0].episodes, { "1:1": "skipped" });
});
