# Korean learning: setup, architecture, and release

Implemented in the existing TanStack Start and native Android apps. The original
specification is preserved in [korean-original-spec.md](korean-original-spec.md).
The root `todo.md` is reserved for the next UI transition.

## Integration

- Web pages: `/korean/daily`, `/korean/weekly`, `/korean/playground`,
  `/korean/history`, and `/korean/settings`, rendered by the existing module routes.
  Registration includes both `modules` and primary `listModules()`. Home has a
  small read-only entry card.
- Android: Korean navigation in the existing Compose shell, separate
  `KoreanRepository`/StateFlow, and the existing encrypted `MOBILE_SECRET` store.
  Package/application ID remains **`life.android`**.
- Web `koreanOperation` server functions and Android
  `POST /api/korean/operation` use the same protected service. The old
  `/api/kotlin`, SMS contract, Pusher channel, finance documents, bill alarms,
  and quarter-hour financial refresh remain compatible.
- Database: separate relational `korean_*` tables. JSONB holds immutable activity
  content and private rubrics; this is not a replaceable module document.
  Postgres remains required even if finance uses coordinator/Blob failover.
  The coordinator's authority and deployment are unchanged.

## Configuration and migration

Configure backend-only `DATABASE_URL`, `APP_PASSWORD`, `MOBILE_SECRET`, and
`OPENAI_API_KEY`. The example key is only `your_key_here`. Rotate the exposed key
referenced in the original specification before using it. Do not put API keys in
Android BuildConfig, public Vite variables, or browser storage.

Both Korean authentication paths fail closed: web requires a configured password
and valid session cookie; Android requires its configured header secret. Web
mutations also require a same-origin request. The stable singleton owner UUID is
created once in Postgres and survives password/secret rotation and learning deletion.
Client-supplied owner IDs are never used for authorization.

Apply `web/drizzle/0002_korean_learning.sql` with the existing database deployment
process before release. It is additive and enables RLS with no client policies.
Use the backend database role with the appropriate table privileges/RLS bypass;
do not grant anonymous learning policies. Do not use `db:push` as a substitute
for reviewing/applying this additive migration to production.

For clean installations, the first authorized learning operation applies the
same idempotent SQL and seeds the reviewed catalog/profile under a Postgres
advisory lock. `ensureSchema()` for generic storage was not changed; it does not
create these tables. The automated drift check keeps runtime SQL identical to the
migration. Once installed, existing activity content is not regenerated on boot.
Cold instances check the schema and catalog in two reads and skip setup when
already installed. Initial catalog seeding uses one bulk insert. Normal reads do
not repeat profile writes or deleted-data cleanup; cleanup runs on creation/deletion.

The model allowlist is in `src/modules/korean/lib/types.ts`; the default remains
`gpt-6-luna`, with explicit `gpt-6-sol` and `gpt-6-astra` choices. Activity models
are saved, and blocked operations offer an explicit override with an audit record.
No automatic model substitution occurs. Documentation is not evidence of this
API project's model access: check those permissions before release.

`KOREAN_MAX_DAILY_TOKENS` defaults to 200,000. The learner preference defaults to
60,000, and the lower limit wins. This is a token allowance, **not a dollar price
guarantee**. Reservations include a conservative input byte bound plus the 6,000
output-token cap, then reconcile actual usage. The dashboard displays confirmed
usage only. Pending/uncertain requests reserve capacity, but failed terminal
attempts and cancelled terminal failures cannot leave stale estimated charges.
Quota rejections settle to zero and stop immediately. Budget errors identify the
app's allowance, confirmed usage, pending reservations, and required capacity;
they are separate from OpenAI billing. Budget days are UTC so timezone
edits cannot reset them. Retries and Playground spend the same allowance. A
durable owner/minute limit caps authenticated learning operations at 90/minute.

## Learning and persistence rules

Daily reserves exactly three unseen canonical noun IDs from the reviewed catalog.
The model explains usage in English and returns only the allowed reviewed examples
and exercises. Counts, IDs, examples, question scope, and points are validated
before release. Supporting words come only from today's words or previously
introduced material. Hangul, the polite copula, and topic particles are explicitly
taught as separate concepts. This constrained first curriculum favors reliable
beginner scope over open-ended vocabulary generation.

Material is introduced when saved teaching is opened, rather than when a job is
accepted. A successfully generated unread lesson continues reserving its words
until opened, including in readable expired history. Expired unfinished generation
is fenced before its unseen words are released for a new lesson. To extend the
60-word catalog, add reviewed nouns with unique stable IDs/canonical forms,
romanization, and appropriate examples to `server/catalog.ts`; preserve old IDs.
When fewer than three unseen items remain, the service returns content unavailable.

The owner profile row serializes creation, draft revisions, completion, sealing,
word introduction, budget reservation, and deletion. Unique constraints back up
official owner/date and owner/week limits. Draft updates require the current
revision; conflicting clients must choose their local or server copy. Submitted
answer revisions use UUID request keys; reusing a key with different content is
rejected. Assisted revisions cannot erase the original independent-correctness
result. Daily finishes only after saved feedback for all three questions and an
explicit finish action. It expires for new answers/completion at its saved deadline.

Weekly freezes material IDs from completed Daily activities in the current week.
It never adds later lessons/imports. The question planner aims for ten questions,
redistributes unsupported categories, and permits a smaller explained exam when
coverage is thin. The starter curriculum tests the taught nominal copula rather
than introducing verb conjugations. Final draft answers are inserted into a sealed
attempt atomically; retries grade those same answers. Percentages and A+ through
D− grades are computed by the backend against actual maximum points, without
rounding at boundaries. Ambiguous questions receive full credit and a visible flag.
Playground uses introduced words or recorded errors and does not change official
grades. Reviewed catalog imports are explicit; they enter exam scope only when
covered in a completed Daily lesson.

## Calendar transitions

Civil dates and Monday week keys use the profile's IANA timezone. Each activity
saves its timezone and absolute UTC opening/expiry instants. Daily resets at local
midnight; weekly expires at the next local Monday midnight. Opening on Wednesday
means Wednesday through Sunday. Reminder time does not gate exam availability.

Timezone and opening-day edits queue for next Monday midnight in the currently
effective timezone. Existing activities retain their keys and deadlines. The
profile keeps monotonic last date/week keys and prior attempt horizons. A backward
shift reuses repeated keys and can defer a new attempt while an earlier saved
window remains active. A forward shift may skip civil dates; it never creates
backdated lessons. No replacement attempt is minted for a repeated/expired key.
These rules are covered by DST and large timezone-shift database tests.

## Durable tutor operations and recovery

The provider integration uses foreground Responses with [low reasoning effort](https://developers.openai.com/api/docs/guides/reasoning).
Legacy saved jobs still follow the [Responses background guide](https://developers.openai.com/api/docs/guides/background)
and [structured-output guide](https://developers.openai.com/api/docs/guides/structured-outputs).
There is no new cron, general queue, coordinator alarm, or unattended job runner.

1. Save the activity, immutable input, prompt/schema versions, and queued job.
2. Atomically reserve usage and claim a 75-second dispatch lease. Provider I/O runs
   outside transactions with a 45-second request timeout.
3. Send `background: false, store: false, reasoning: { effort: "low" }`, validate
   the returned response, and save it before returning the ready lesson or feedback.
   The job UUID is also sent as `X-Client-Request-Id` for diagnosis.
4. Authenticated activity/retry operations still reconcile legacy known background
   responses. Clients poll only pending work. New foreground requests normally
   finish in the initiating call. Weekly submission saves/seals first. Activity
   mutations return dashboard updates in the same response, avoiding a second call.
5. Validate and transactionally commit only if the input revision and deletion
   generation still match. Invalid output and provider failures stop immediately
   and offer explicit recovery of the saved scope. Quota/credit exhaustion is
   distinct from temporary rate limits; only transient failures retry automatically.
   Explicit model recovery is audited. Known rate limits honor a bounded `Retry-After` delay.

A process lost between provider acceptance and saving its ID produces an
**unknown outcome** after the lease expires. It never automatically dispatches a
replacement. The UI preserves the saved activity and explains that operator
reconciliation is required. Diagnose with the saved job/client request ID and any
provider request ID. If an operator establishes the original response ID, attach
it to that same protected job and mark it `running` with no lease so the next
authenticated activity status can reconcile it. Do not create another official
activity or clear its period lock. If acceptance cannot be established, an operator
must explicitly resolve the billing risk before requeuing the existing input.

Network loss during a known-response GET retries that GET. An unavailable model
does not erase drafts or a sealed exam. A budget failure pauses the same operation
until the allowance is increased or the UTC budget day changes. AI marking remains
a learning aid, with visible ambiguity flags and saved review suggestions.

After a legacy background result is durably saved, the backend attempts to delete
its stored provider response. New foreground requests use `store: false`.
Learning deletion best-effort cancels/deletes known outstanding responses;
late responses are discarded and cleaned up. These cleanup calls can fail, and
provider retention/abuse-monitoring policies and database backups still apply.

## Privacy and client caching

All activity responses select learner-facing fields explicitly. Private rubrics,
accepted-answer guidance, provider input, and unfinished exam feedback are excluded
from APIs, exports, SSR hydration, public Pusher events, and generic document/file
storage. Tutor text is rendered as escaped text. Provider errors are sanitized.

Web learning data loads in client effects. Draft caches are namespaced by owner,
deletion generation, and activity. Sign-out and deletion clear them. The service
worker and offline warm-up exclude `/korean` navigation; cache version v3 removes
old navigation caches. No official backend fallback uses local progress.

Android uses atomic files in its private, non-backed-up Korean directory for
sanitized dashboard state and drafts. Entry/resume refreshes learning server state.
Cached/offline drafts are clearly device-local; server saving is explicit. Sign-out,
credential rejection, server changes, and deletion clear learning caches. Expired
cached activities become read-only. The encrypted mobile credential remains in
the existing SecretStore and authenticated request header.

Export includes learner-facing activity history, released feedback, introductions,
settings, and original answer revisions. Delete affects Korean only, increments
the data-generation fence, clears progress/drafts/reviews and jobs' private input,
and disables reminders. Minimal unexpired period locks, the current UTC budget
ledger, and short request-limit counters remain. Expired deletion tombstones are
pruned on subsequent authorized operations; the owner UUID and monotonic period
horizons remain to prevent duplicate attempts across timezone changes.

## Android reminders

Enable reminders and save Korean Settings **on the phone** to select its stable
device UUID. Other Android devices cancel their learning alarms after sync. A
separate learning channel uses generic lock-screen text, explicit Daily/Weekly
PendingIntent identities, durable local delivery receipts, a snooze action, quiet
hours, exact-alarm permission checks, and an inexact fallback. No learning lesson
is generated by an alarm. Boot, upgrades, clock/timezone changes, and permission
changes restore schedules. Snooze deadlines are persisted for reboot recovery.

Completion/sealing/settings synchronization cancels obsolete reminders. An offline
phone cannot know a completion made elsewhere; status says “Scheduled on this
device.” Pending receipts sync through authenticated operations. First release
does not promise globally exact-once delivery across offline devices. A Sunday
quiet-hours delay that would enter an expired exam window defers into the next
valid opening window instead.

Notification denial keeps in-app reminders available. Android offers calendar-app
insertion and permission/settings actions. Web offers next-event `.ics` downloads;
these are individual civil-time events, not fixed UTC repeating schedules. There
is no browser push subscription or VAPID delivery setup in this release.

## Validation and release order

Local checks:

```bash
cd web
npm test
npm run typecheck
npm run build
npx playwright install chromium  # first browser setup only
npm run test:korean-ui
```

The normal test suite starts its own ephemeral native PostgreSQL cluster, never
uses `DATABASE_URL`, and removes its fixtures. It proves concurrent starts/drafts,
single sealing, cross-client/HTTP resume, budget races, assisted revisions,
generation validation, unknown outcomes, lease recovery, deletion during provider
I/O, expiry, grade boundaries, timezone transitions, and RLS. Browser checks start
an isolated local server with empty database/API configuration. Explicit intercepted
UI fixtures exercise desktop/phone draft resume, reveals, settings, and layout;
missing setup is tested separately and never falls back to demo data in the app.

```bash
cd mobile
JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 \
ANDROID_HOME=/home/adiya/Android/Sdk \
./gradlew :app:testFirebaseDebugUnitTest :app:assembleFirebaseRelease
```

Use the existing signing identity. Required signed artifact:
`mobile/app/build/outputs/apk/firebase/release/app-firebase-release.apk`.
Android unit tests cover HTTP authorization/contract, saved grading state,
notification destination normalization, synchronized completion, quiet hours,
DST, and pending timezone settings. These are not physical-device alarm tests.

Release sequence: apply the additive migration and configure/verify backend model
access; deploy the existing Vercel app; distribute the compatible signed APK via
the existing GitHub/Firebase workflow. Publishing was not performed by this local
implementation. No coordinator deployment is needed.

Before production rollout, still perform: live provider/model access and foreground
latency checks using a funded API key; Korean tutor-quality review with real valid
alternatives and speech levels; physical-device notification permission, exact/
inexact delivery, quiet hours, snooze/reboot, and cold/warm intent tests; and a
real web/phone cross-client session against the migrated backend. Automated tutor
fixtures test contracts and deterministic behavior, not live model accuracy.
