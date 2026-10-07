# Movie Tracking

Movies and TV shows share an ordered personal watchlist at `/movies`. The Android
Movies tab reads and updates the same `movies/data.json` document.

## Setup

1. Request a developer API credential at https://www.themoviedb.org/settings/api.
2. In the existing **web application's Vercel environment variables**, set either:
   - `TMDB_READ_ACCESS_TOKEN` — the API Read Access Token (recommended), or
   - `TMDB_API_KEY` — the v3 API key.
3. Redeploy the web app. For local development, put the variable in the ignored
   `web/.env` file. Do not prefix it with `VITE_`, commit it, or put it in Android.
4. Deploy the updated storage coordinator **before** using Movies in coordinator
   mode. It imports the document allowlist from `web/src/lib/storage-protocol.ts`.
   The new namespace initializes safely on first use; no existing data migration
   is needed. Existing storage credentials are reused.
5. Build/install Android using the existing Firebase distribution workflow.

The API is free for noncommercial use with TMDB attribution. Both interfaces show
the approved logo and notice. Commercial use requires reviewing TMDB's licensing.
TMDB supplies metadata and images, not playable movies or automatic watch detection.

## Behavior

- Search movies and TV, add once per media type + TMDB ID, and reorder with up/down.
- Set planning/watching/paused/dropped/completed, and save notes or a time position.
- Track each episode as unwatched/watched/skipped; undo by selecting unwatched.
- “Watched through here” marks earlier episodes **in that season only**, keeping
  explicit skips. Specials are season 0 and remain separate.
- Opening a season fetches its episodes. “Refresh title information” updates
  season/episode totals without replacing personal progress. Metadata caches for
  up to one hour; search caches for one minute. Future and missing dates are shown.
- Unwatched/skipped episode descriptions are hidden until explicitly revealed.
- Completion is manual; a newly announced season does not overwrite your status.
- Web uses `createModuleStore` for local cache, offline changes and conflict UI,
  and immediately attempts to sync edits. Android keeps the last loaded list in
  memory and requires a successful server response before accepting an edit.
  Refresh/retry is required after an uncertain Android save; failed edits are not
  silently replayed. Android offline persistence is not part of this change.
- Watchlist timestamps are checked inside a transaction/coordinator CAS retry so
  stale clients cannot overwrite newer changes. A conflict requires refresh on
  Android, or choosing the appropriate copy through the web's existing sync UI.

## Integration

The web catalog server function uses the existing session-auth middleware. Android
uses authenticated `POST /api/kotlin?module=movies` with `x-mobile-secret`; requests
with an Origin header are rejected. Existing snapshot and bank-SMS handlers retain
their original behavior. Metadata operations do not need document storage.

The `movies/` namespace is independent of finance and Korean data. No new deploy,
database table, client secret or package dependency is introduced.

TMDB reference: https://developer.themoviedb.org/docs/getting-started
Logo source (unmodified SVG and equivalent Android vector):
https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg

## Verification

```sh
cd web
npm ci
npm run typecheck
npm run build
node --import tsx --test src/modules/movies/lib/*.test.ts
npx playwright test tests/movies-ui.spec.ts
```

```sh
cd mobile
./gradlew :app:compileFirebaseDebugKotlin :app:testFirebaseDebugUnitTest
```

Live TMDB requests require your credential. Automated catalog tests use fixtures.
