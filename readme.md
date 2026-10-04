# My Personal Space

Two projects, one personal hub:

| Folder | What | Deploy |
|--------|------|--------|
| `web/` | Web hub (spend + savings). TanStack Start on Vercel. | `https://glpzghoo.vercel.app` |
| `mobile/` | Android app. Same numbers live via `GET /api/kotlin` + Pusher; optional bank-SMS relay to `POST /api` (off by default). | Sideload the **release** APK (same signing key every time) |

The website is the source of truth. The phone never uses the hub login cookie. Bank SMS hits `POST /api` from MacroDroid or (opt-in, requires `SMS_SECRET` + setup) the Android app’s own relay; the server dedups by message hash, so running both is safe and the phone never logs expenses by default.

**Rule:** rebuild the APK whenever the Android app changes.

```bash
cd mobile
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export ANDROID_HOME=/home/adiya/Android/Sdk
./gradlew :app:assembleRelease
./gradlew :app:testDebugUnitTest
```

APK: `mobile/app/build/outputs/apk/release/app-release.apk`. Needs `keystore.properties` + `release.keystore` (gitignored; see [`mobile/README.md`](mobile/README.md)). Uninstall any debug-signed install first.

## Run the web hub

```bash
cd web
npm install
# .env needs APP_PASSWORD, DATABASE_URL (Supabase), SMS_SECRET, MOBILE_SECRET, PUSHER_*
npm run dev    # http://localhost:3000
```

Storage is **Supabase Postgres** (Drizzle). JSON documents live in `documents`; uploads in `files`. All spend/savings math runs on Vercel or in the browser — not on Supabase compute.

Before submitting web changes, run the local checks:

```bash
cd web
npm test
npm run typecheck
```

If Vercel Blob still holds `spend/data.json` / `state/planner.json` and is readable:

```bash
cd web
npm run migrate:blob
```

If Blob is quota-blocked, open the hub in a browser that still has the local cache; that copy is pushed to Postgres.

## Android contract (short)

Full notes: [`mobile/README.md`](mobile/README.md).

- Base: production `https://glpzghoo.vercel.app`, local `http://10.0.2.2:3000`
- `GET /api/kotlin` with header `x-mobile-secret: $MOBILE_SECRET`
- `x-timezone: Asia/Ulaanbaatar` (or the device zone) so the day rolls over at 00:00 like the web
- `401` unauthorized · `503` `MOBILE_SECRET` / `DATABASE_URL` missing · `500` server error
- Snapshot `version` is `1`. Amounts are numbers (₮ formatted in the UI).
- Pusher channel `spend`, event `expense-added`, public key from the snapshot
- Store the secret in EncryptedSharedPreferences. Never in BuildConfig.

## Tech stack

- Web: TanStack Start, Vite, Nitro, Tailwind, Drizzle + `postgres`, Pusher
- Android: Kotlin, Jetpack Compose, OkHttp, kotlinx.serialization, Pusher
- Base currency: MNT (`₮`); Bills support foreign currencies using stored Golomt non-cash sell estimates.

## Korean learning

The existing web and Android apps now include Daily, Weekly, Playground, History, and learning Settings backed by dedicated protected Postgres tables. See [setup and release notes](web/docs/korean-learning.md) before enabling the tutor or distributing the compatible APK. The Android application ID remains `life.android`. The next UI/GSAP transition is planned in [todo.md](todo.md).
