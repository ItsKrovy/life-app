# Fasting tracker: product, design, and implementation plan

Status: implemented locally; production release awaits qualified clinical review and the physical three-device scenario checks.

Implementation and rollout notes: `web/src/modules/fasting/README.md`. Web, Android, Windows, shared catalog/fixtures, native commands, coordinator validation, offline ending recovery, and per-device reminders are implemented. Automated verification on 2026-10-22: 232 web tests, 32 coordinator tests, 68 Android tests, 14 Rust tests, 4 browser flows, and desktop settings UI checks passed. Web production build, coordinator dry-run packaging, Android signed release APK, and Windows target compilation passed.
Prepared: 2026-10-22. Platforms: web, Windows desktop, and native Android.

## 1. Product direction

Build **Fasting**, a guided fasting module inside Life at `/fasting`. The experience should answer three questions immediately: **How long have I fasted? What might be happening? What should I do next?**

The core is a dependable timer with a thoughtfully written companion timeline. Scientific information is general education tied to elapsed time, not a measurement of the user's metabolism. A person can choose hours or days, start on any platform, and open the same session on the others.

Use Life's existing navy/violet visual language, theme settings, authentication, document storage, and Pusher synchronization. Web and Windows share the web interface; Android gets a native Compose implementation of the same experience. This is a new module in the existing app, not another application or deployment.

## 2. First release

### Set up a fast

- Presets: 12, 14, 16, and 18 hours. Default to an unselected choice rather than recommending a duration based on no health information.
- Custom duration: hours/days selector plus optional hours/minutes remainder. Show the equivalent total and the exact intended end date/time before starting. One day means 24 elapsed hours, including across daylight-saving changes.
- Start now or enter when the last calories were consumed. Backdated sessions must not replay a queue of already-passed milestone alerts.
- Validate positive, finite durations, valid timestamps, and end after start; reject future actual starts and overlapping sessions. A planned future start can be saved separately as a reminder, never as a fast that is assumed to have started.
- A brief first-use suitability card explains who should seek clinical advice before fasting. Selecting 24 hours or longer adds an extended-fast notice before starting. This 24-hour threshold is a product safeguard, not a clinical guarantee that shorter durations are safe. Days remain supported.
- Show a confirmation with duration, start, intended end, and reminder choices. Persist Start immediately; a short text-edit debounce is inappropriate for an explicit lifecycle action.

### During a fast

- Large elapsed timer, target progress ring, remaining time, and start/end dates. Show days explicitly after 24 hours: `1d 06h 12m`.
- A current guidance card with **What may be happening**, **Try this**, and **Did you know?** sections. The plain-language explanation comes first; the scientific term is optional detail.
- A timeline with past, current, and upcoming entries. All entries are readable from the start. Selecting a future entry previews its content and does not change the session, current phase, or timer.
- A visible distinction between the user's goal and educational checkpoints. The goal can be anywhere, including between checkpoints.
- Edit the start time or goal, add a note, and record an optional hunger/energy/mood check-in. Correcting the start recomputes the entire timeline and reminder schedule.
- End fast remains easy to reach. Ending early is a normal outcome, with the actual duration preserved.
- Reaching the goal displays **Goal time reached**. The ring stops at 100%, elapsed time continues, and the app asks the user to record the actual ending. It never assumes food was eaten or automatically extends the target.
- There is no biological pause button. If food was consumed, end the session; muting reminders only mutes reminders.
- Pending/offline/conflict states remain visible without replacing the timer with a blocking spinner. An offline End action is always available and records the user's actual chosen end time for later reconciliation.

### Ending and history

- End sheet: actual end time, optional check-in/note, and a concise next-meal guide appropriate to the duration.
- Summary: actual duration against the chosen goal, personal notes, and an option to plan another session. Use neutral wording such as **Fast recorded**, including when ending early.
- `/fasting/history`: session list, calendar view, duration by week, optional mood/energy patterns, and edit/delete with undo. Overnight sessions remain one session and are grouped by start date in the start timezone.
- `/fasting/learn`: the same sourced guide cards, grouped by topic, available without starting a fast.
- `/fasting/settings`: reminder preferences, quiet hours, duration defaults, and privacy controls. Device notification capability and local notification preferences are shown separately from cloud settings.
- A small read-only home card shows the current fast or most recent session and links to the module. Do not put a second editable timer controller into the home widget.

### Deliberately outside the first release

Automatic repeating fasts, fasting leaderboards, escalating streaks, weight-loss/calorie predictions, wearable glucose/ketone integrations, AI-generated medical advice, and an iOS app. In this repository, “mobile” means the existing native Android app. Mobile web remains responsive.

## 3. The timeline and its writing

**An hour label is a content delivery checkpoint, not a biological switch.** Meals, activity, health, medication, and individual metabolism change the timing. Show **Approximate educational timeline** near the guide and label the section **What may be happening**.

For example, replace “At 18 hours your body has digested everything and is entering ketosis” with:

> Around this part of a fast, your liver may be producing more ketones as fat use increases. The timing varies. This timer cannot tell whether you are in ketosis.

The metabolic review describes a broad transition often occurring around 12–36 hours, rather than a universal hour-18 event [S1]. Digestion also continues through multiple organs; “everything is digested at 18 hours” is not a defensible timer claim [S2].

### Initial editorial map

The times below select useful reading. They must not be drawn as sharp boundaries between measured physiological states. Timed tips are editorial prompts, not claims that a medical intervention becomes necessary at that hour.

| Checkpoint | What may be happening / sample fact | Practical companion |
| --- | --- | --- |
| Start | **Set your starting point.** The timer begins at your recorded last calorie intake. Digestion is a process, not an instant switch [S2]. | Check the intended end time and choose reminders. “You can end whenever you need to.” |
| Around 4h | **Digestion carries on.** The stomach passes food into the small intestine, where further digestion and nutrient absorption happen [S2]. | Keep water available for this non-dry-fasting tracker. Hydration guidance is general, without a compulsory volume [S3]. |
| Around 8h | **Stored energy bridges the gap.** The liver stores carbohydrate as glycogen and can release glucose between meals [S1]. | Review how you feel; stopping is always an available action. Do not interpret dizziness as proof the fast is “working.” |
| Around 12h | **Fuel use changes gradually.** As a fast continues, the contribution from stored fuels can change. There is no precise timer-only diagnosis [S1]. | A short check-in: hunger, energy, mood. Any serious symptoms take priority over the timer. |
| Around 16h | **Ketones, explained.** The liver can make ketones from fat for use as fuel. A clock cannot measure their concentration [S1]. | Recheck the chosen end time and plan the next meal. No suggestion to extend the fast to reach the next educational card. |
| Around 18h | **A flexible fuel system.** Ketone production may be increasing; last meal, activity, and physiology influence timing [S1]. | If the chosen goal is reached, end and record it. If it is not, checking in or ending early remain normal choices. |
| Around 20h | **Duration is not a health score.** Longer fasting periods are not necessarily better [S3]. | Prepare a normal balanced meal for an ordinary short fast. Do not “make up” for eating by planning a longer next fast. |
| 24h | **Extended fast.** The content changes to caution and wellbeing rather than promised new benefits; longer fasts can be risky [S3]. | Keep End visible and encourage individualized clinical guidance before continuing an extended fast. |
| 36h / 48h / 72h | **Check in with your care plan.** These are duration markers, not new biological achievements. The app cannot monitor glucose, fluid balance, or electrolytes. | Show brief safety-oriented cards and clinician contact guidance. No “deep detox,” “immune reset,” or escalating reward animations. |
| At a multi-day ending | **Ending needs context.** After little or no intake for more than five days, reintroducing nutrition can require clinical monitoring [S6]. Risk is not determined by duration alone. | Direct the user to professional guidance for ending prolonged fasting; do not generate a DIY refeeding or electrolyte protocol. |
| Any chosen goal | **Your chosen time is here.** This is an elapsed-time milestone, not a measured metabolic result. | End and record actual time, or explicitly edit the goal. No automatic target extension. |

### Content model and delivery

- Launch with approximately 30–40 short, edited cards across preparation, physiology, drinks, check-ins, sleep/routine, ending, myths, and extended-fast cautions. The initial table is the editorial outline, not the complete library.
- Each card has `id`, `kind` (`fact`, `tip`, `guide`, `safety`), `deliveryCheckpointMinutes`, `title`, short `body`, optional `detail`, `sourceIds`, `scope`, `evidenceNote`, `reviewedOn`, and `contentVersion`.
- Use `deliveryCheckpointMinutes`, not `ketosisStartsAt` or another field implying a measured state. Different cards can cover overlapping time ranges.
- Give every physiological or clinical statement a source. A source drawer shows institution/author, title, link, publication date when available, and editorial review date. Avoid unearned “medically reviewed” badges.
- Prioritize a relevant safety message over a normal tip, then show the current guide. Additional facts are user-browsed rather than an auto-rotating carousel.
- At a given checkpoint, use stable card IDs/order across platforms. Do not randomly choose a different “current state” on each device.
- Share a versioned JSON content catalog from the repository, package it in web and Android, and expose the current catalog version through the authenticated snapshot. Older clients can report that newer guidance is available without breaking their timer. Do not copy separately maintained prose into Kotlin.
- Bundle enough content for offline use. Past the authored timeline, retain elapsed-time tracking and show extended-fast guidance; never extrapolate invented physiology for later days.
- Ship curated content, with a qualified clinical review of health copy as a release gate. No runtime LLM is needed.

## 4. Product safety and tone

These requirements are part of the companion's quality, not an extra warning screen on every visit.

- First-use suitability guidance covers under-18s, pregnancy/breastfeeding, eating-disorder history, diabetes and relevant medications, and other conditions needing individual advice [S3–S5]. Keep this local/minimal where possible; do not require collecting a medical profile.
- This first release describes calorie-free, water-permitted fasting. Religious dry fasting and pre-procedure fasting need different instructions and are not silently treated as the same mode.
- Check-in options include **I don't feel well**. The response offers End immediately and appropriate medical-help guidance. Severe dizziness, fainting, confusion, or chest pain must not receive motivational “push through” copy [S7, S8].
- Never recommend medication changes, supplement doses, salt quantities, universal water targets, or a personalized refeeding schedule.
- No autophagy countdown, fat-burn percentage, detox state, organ-cleanliness claim, guaranteed mental clarity, or calories-burned counter derived from elapsed time.
- Celebrate attention and honest logging, rather than progressively longer restriction. No failure language for ending early, no lost-streak pressure, and no prompts to compensate for food.
- Notifications use a privacy-conscious default such as **Your planned time is here**; detailed fasting information on the lock screen is opt-in.

## 5. UI/UX design specification

### Recommended direction: Orbit

A calm, polished instrument inside the existing Life shell. The visual hierarchy is **elapsed time → current guidance → chosen finish → next action**. Use generous space and a limited number of purposeful surfaces.

- **Palette:** Life navy background, slightly elevated solid navy cards, violet for fasting progress and selection, pale lilac for educational accents. Reserve amber for caution and green for real success/sync status. Provide corresponding light-theme tokens.
- **Type:** existing Geist for interface text, Geist Mono/tabular numbers for the timer. Desktop timer around 56–72px, mobile around 44–56px, adapting to days/long values and larger system text. Secondary text remains readable.
- **Geometry:** 20–24px panel corners, subtle borders, compact labeled pills, 44px minimum touch targets. Use the existing shell's spacing, primitives, and focus styles.
- **Hero:** segmented SVG progress ring with elapsed time in the center. Segments correspond to time checkpoints with accessible labels; use a uniform elapsed-time scale, with the goal capped at 100%. Do not imply a percentage of ketosis or fat burned.
- **Current guide:** a source-linked explanation paired with one useful action. The “Did you know?” fact is smaller and optional. No endless card feed competing with the timer.
- **Journey rail:** a compact horizontal timeline on wide screens and a vertical, readable timeline on phones. The current point is marked with text as well as color. Previewing a point marks it **Preview**, leaving the current marker intact.
- **Plan editor:** focused dialog on desktop, bottom sheet on phone, numeric duration input, preset chips, start-time editor, end-time preview, and Save. All adjustments are keyboard accessible; dragging is optional.
- **End sheet:** large End action, optional reason/check-in, explicit actual time. An accidental tap opens the sheet; confirming it records the session. Offer a brief undo without falsifying the original ending time.
- **History:** quiet calendar/duration chart, a useful session list, and session details. Actual and planned durations are labeled separately. Avoid a dense analytics dashboard in the first screen.

### Alternative direction: Journey

Use a compact timer header and make the vertical guide the dominant element. The current card is expanded, older entries collapse, and upcoming entries remain inspectable. This is useful for someone who wants the companion's explanations to lead; Orbit is recommended because daily progress is faster to scan.

### Layout by platform

| Surface | Layout and behavior |
| --- | --- |
| Wide web / Windows | Existing Life sidebar; page header and local navigation; two-column timer/guide composition; timeline below; Start/End in a consistent position. |
| Narrow/mobile web | One column; timer first; current guide next; timeline vertical; bottom action area respects safe areas and never obscures content. |
| Native Android | Compose screen, same semantic colors and content; native bottom sheets, accessibility semantics and back behavior; persistent notification shows timer state when enabled. Make Fasting discoverable from Home and the existing navigation pattern without squeezing an already crowded bottom bar. |
| Home widgets | Read-only session status and link on web/desktop and Android Home. |
| Windows background | Tauri tray state and optional goal toast when its native process is running, even if the window is hidden. |

### Motion specification

`framer-motion` is already installed in `web/package.json`. Use it for web/Windows, an SVG for the ring, and Compose's native animation APIs on Android. A second animation engine such as GSAP is unnecessary for this design. Reconsider GSAP only if a later authored illustration needs complex choreography.

| Interaction | Behavior |
| --- | --- |
| Start | One short transition from setup to the running timer; ring settles to the computed progress. Backdated starts settle to actual progress rather than animating through all missed hours. |
| Timer | Update text from absolute time; animate the ring only as needed. Stable digit widths prevent layout shifting. Avoid rolling every digit every second. |
| Guide changes | Approximately 180–250ms content transition with a small displacement. Keep focus and reading position stable. No unsolicited scroll to a new card. |
| Timeline preview | Selection indicator moves smoothly; detail panel changes without moving the real elapsed-time marker. |
| End | Approximately 250–350ms transition into a recorded summary. No confetti, urgency pulse, or prolonged-fast victory animation. |
| Reduced motion | Static ring updates and immediate or subtle opacity changes; no parallax, breathing loop, or mandatory motion. Respect OS preferences [S9]. |

Avoid scroll hijacking, continuous decorative particles, full-screen blur on low-power phones, and frame-by-frame React state updates. Suspend foreground presentation ticks when hidden; time still advances mathematically.

## 6. Time, state, and data contract

Use one document, **`fasting/data.json`**, with the normal `{ updatedAt, data }` envelope. `data` has a schema version, sessions, shared preferences, and an optional separately modeled future reminder. Preserve the existing coordinator `{ generation, revision }` metadata outside the application data.

Suggested session fields:

```ts
type FastingSession = {
  id: string;
  startedAt: string;             // UTC ISO instant; user-recorded actual start
  plannedDurationSeconds: number;
  endedAt: string | null;        // UTC actual end; never inferred from the target
  startTimeZone: string;         // IANA zone for stable historical grouping
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;      // tombstone prevents stale-device resurrection
  note: string;
  checkIns: Array<{
    id: string;
    at: string;
    hunger?: number;
    energy?: number;
    mood?: string;
  }>;
};
```

The application enforces **at most one active, non-deleted session**. Target-reached is derived, not a second persisted timer state. Planned end is derived from start plus duration, and actual duration from actual end minus start.

- Compute `elapsed = max(0, (endedAt ?? now) - startedAt)` on every visible tick. Do not save the counter, decrement a stored value, or write every second/minute.
- Compute remaining from absolute timestamps, clamp the progress ring to 100%, and show a neutral **Past planned time** value after the goal.
- Use UTC instants for storage and durations. Render current-device local dates with timezone labels when needed. Traveling changes displayed local times, not elapsed duration.
- Include server time in authenticated sync responses. Estimate device offset on receipt; use a monotonic clock between anchors while foregrounded. Re-anchor on resume/reconnect, and show uncertainty after a substantial offline clock change rather than silently inventing hours.
- Web SSR renders a neutral timer placeholder until a client time anchor is available, avoiding hydration disagreement. Android uses its monotonic clock between trusted anchors; Windows background timing must also recover from sleep/clock changes.
- Session correction, ending, deletion, and goal changes are explicit mutations; preserve the originally recorded user timestamp when a queued offline command is later accepted.

## 7. Cross-platform persistence and synchronization

Follow root `AGENTS.md` and `web/AGENTS.md`. The current repository additionally uses a per-document storage coordinator and immutable replicas; do not bypass that path with a direct Postgres write or a second timer backend.

### Write flow

1. Validate the proposed session command and schema. Use `createModuleStore` for the web cache/optimistic state, hydration, dirty-edit protection, and existing conflict UX.
2. Keep stable session and operation IDs. An operation includes the expected coordinator version and the user's original action timestamp. Retry the identical operation ID if acknowledgement is lost.
3. Persist through the coordinator's conditional commit, including operation receipt and durable effects job.
4. After persistence, publish only `document-changed` with `{ pathname: "fasting/data.json", operationId }`. No notes, check-in scores, health information, or full session payload goes into Pusher.
5. Each client debounces event bursts, deduplicates operation IDs, and loads the authenticated current document. Preserve local edits made during reads/writes and run a trailing refresh/save when necessary.
6. A successful save remains successful when Pusher is unavailable; the coordinator retains delivery failures for retry. Reads and clean remote hydrations never emit another write/invalidation.

### Authentication and native API

- Web uses its existing session-authenticated server functions.
- Extend the authenticated native contract with `POST /api/kotlin?module=fasting`, dispatching before the existing SMS handler, following the established Movies module pattern. Actions: read, start, update goal/start, end, check-in, update note/settings, delete/restore. Validate each action server-side and use conditional coordinator writes; do not trust a native client to enforce the single-active-session rule.
- Include a compact optional `fasting` snapshot and document version in the regular `GET /api/kotlin` response so Android Home and the Windows background process can schedule/cancel their local reminders without opening the feature. Put detailed history behind the module read. Preserve old-client decoding compatibility.
- Native calls retain `x-mobile-secret`, `x-timezone`, and existing secret storage. Responses remain private/non-cacheable. Credentials never enter the document, local timer cache, or Pusher.

### Conflicts and offline behavior

- Local storage/cache is not a separate authoritative copy. A pending write is visibly pending until accepted.
- Concurrent Start commands: one conditional commit wins; the second device reloads and offers to open the existing session. Never silently create two live fasts.
- Concurrent note, goal, start, End, and delete changes: preserve the local draft and show the existing explicit reconciliation flow when values differ. Present the specific affected values rather than silently using the newest device clock.
- Additive check-ins can merge by stable ID only under a documented deterministic rule and a fresh conditional retry. Deletion tombstones survive stale/offline refreshes. Never auto-merge incompatible active sessions.
- If a document conflict blocks an offline End, retain that recorded ending locally and offer **Apply my recorded end to this session** after fetching the current state. Never discard it or require someone to keep fasting while sync is repaired.
- Refresh on startup, resume, manual retry, and successful Pusher subscription/reconnection. The countdown and local notifications require no routine network polling.
- After a disconnect, reconcile reminders before showing new alerts. Treat unsynchronized state as uncertain; do not fire stale “continue fasting” or catch-up encouragement notifications.

## 8. Reminder contract

- Default: goal reminder only. Milestone tips and optional check-in reminders require opt-in and respect quiet hours. In-app guide changes do not need notifications.
- Use a stable local delivery key composed of session ID, reminder kind/checkpoint, and schedule signature. Keep the delivered-marker ledger per device. Recomputing a plan must not repeat the same already-delivered reminder.
- Cross-device simultaneity is explicit: enabled devices may each notify once. Offer **Remind on this device** controls. A later primary-device handoff would need server coordination; do not promise global exactly-once delivery in the first release.
- Android uses local OS scheduling plus the existing background listener to reschedule when documents change. Use an OS countdown/chronometer where appropriate; do not wake the app every second. Respect notification permissions and Android scheduling limits; show that alert timing is approximate unless the relevant capability is available.
- Windows uses the existing Rust background timer/tray process and compact cached session schedule. Hidden windows can still notify; a quit/shut-down computer cannot. On wake, emit at most the currently relevant goal reminder, not a sequence of missed tips.
- Web provides an in-page alert while open. A closed browser is not promised reliable scheduled notifications; adding that capability would require a separate push/scheduling design.
- On End, correction, goal edit, or deletion, cancel obsolete local reminders. If another device changes the session while a device is offline/asleep, its cached reminder can be stale; refresh/reconcile as soon as the OS allows, explain offline status, and avoid wording that tells someone to continue.

## 9. Repository change map

These are proposed additions/edits, not files already implemented by this plan.

| Area | Concrete touchpoints |
| --- | --- |
| Web module | Copy `web/src/modules/_template/` to `web/src/modules/fasting/`; add `module.ts`, `page.tsx`, `widget.tsx`, `lib/types.ts`, `lib/store.ts`, pure timing/content selectors, authored content, and server/native service functions. Components: timer, plan editor, current guide, timeline, end sheet, history. |
| Routing/navigation | Register in `web/src/modules/registry.ts` **and update its explicit `listModules()` list**. Add a read-only card to the currently hand-written `web/src/components/shell/home-hub.tsx` layout. Use existing module/subpath routing; do not add feature routes under `src/routes/`. Raw native API changes stay in the existing API route. |
| Storage | Add `fasting/data.json` to `web/src/lib/storage-protocol.ts`; use `blobPrefix: "fasting/"`. Add the absent-document initializer/normalizer through the existing conditional coordinator path. Deploy the coordinator as well as web: an old allowlist rejects the path. |
| Effects | Reuse generic `web/src/lib/storage-effects.ts` delivery and coordinator retries. Add coverage proving the new path participates; do not introduce a separate public health-data event. |
| Native API | Extend `web/src/routes/api/kotlin.ts` dispatch and optional compact snapshot. Reuse the current mobile authentication and action-validation pattern. |
| Android | New `mobile/app/src/main/java/life/android/fasting/` models, repository, native screen, content loader, reminder scheduler. Integrate `AppContainer.kt`, `ui/LifeViewModel.kt`, `ui/LifeRoot.kt`, `ui/home/HomeScreen.kt`, `data/Models.kt`, `realtime/DocumentSync.kt`, background listener, and boot/time-change rescheduling as required. Add the path to both document and snapshot relevance sets. |
| Windows | Extend `desktop/src-tauri/src/model.rs`, native cache, notification preferences, `native/monitor.rs` snapshot relevance, and timer scheduling. Web UI is reused. Prevent the generic “document updated” toast from duplicating a dedicated fasting alert. |
| Shared parity fixtures | Add versioned JSON timing/lifecycle/content-selection cases consumed by TypeScript, Kotlin, and Rust tests. Share data/contracts rather than claiming those runtimes execute one implementation. |

## 10. Build order and acceptance gates

1. **Contract and content:** finalize lifecycle rules, schema, commands, conflict behavior, timeline catalog and clinical review. Write cross-runtime fixtures for boundary times, goals and overnight/multi-day sessions. Gate: the guide never states an unmeasured biological event as fact.
2. **Durable vertical slice:** register/initialize the document; support authenticated Start, read and End; add event invalidation; make two web clients and the native API observe the same accepted session. Gate: retrying a lost acknowledgement does not duplicate a start/end, and Pusher failure does not fail a save.
3. **Polished web/Windows interface:** build Orbit, setup, guide preview, end flow, history, and home card using existing primitives and Motion. Gate: all flows work with keyboard, reduced motion, light/dark themes, narrow screens, and long day values.
4. **Android parity:** native Compose screen, same catalog, state rules, cached timer and mutation retry/conflict experience; wire Home/navigation and document listeners. Gate: start on phone, edit on web, end on Windows, and history agrees everywhere after reconnect.
5. **Background companion:** Android local reminders and Windows tray/goal reminders with cancellation, deduplication, quiet hours and boot/resume handling. Gate: no notification flood on backdate/reconnect and no storage requests from local timer ticks.
6. **Failure and release checks:** run targeted automated checks and a three-device scenario matrix. Deploy backend/coordinator compatibly before installing rebuilt native clients; an older backend's unsupported module response must produce a clear update-required state. Verify the new path against the deployed coordinator before exposing Start. Ship no production mutation as part of planning.

### Required verification scenarios

- Start on each platform; the other two receive one refreshed state with a matching session/goal/end time.
- Two simultaneous starts; duplicate submissions; lost acknowledgement; offline Start vs an already-started remote session; offline End while the goal is edited remotely.
- Goal/start corrections, check-ins, note drafts during an in-flight read/save, delete/undo, and stale-device reconnect without deleted-session resurrection.
- End before goal, at goal, and after goal; target time passing while every client is closed; confirm only actual End determines history duration.
- Restart, browser reload, phone reboot, Windows sleep/wake, airplane mode, failed Pusher delivery/retry, reconnect event bursts, clock changes, DST and timezone travel.
- Backdated sessions, fractional/custom durations, 1d 6h goals, multi-day history, values beyond the authored guide, and long localized text.
- Reminders denied, delayed by OS, disabled per device, muted by quiet hours, canceled remotely, and deduplicated after restart. No claim of alert delivery while a device cannot run.
- Timeline preview leaves the timer unchanged; no duplicate future milestone/goal; sources remain accessible offline as metadata and online as links.
- Accessibility: focus restoration, form errors, 200% text, contrast, screen reader labels (do not announce every second), touch targets, and reduced-motion state transitions.
- Performance/network: steady timer updates make zero storage requests; route/content loading remains responsive and no high-frequency background rendering loop persists.

Run the repository's relevant web typecheck/lint/tests, coordinator tests/build checks if the protocol is touched, Android tests/release build, and desktop Rust/UI checks. Use browser/device flow tests for meaningful behavior rather than snapshots that only mirror component markup.

## 11. Research sources

These sources support the editorial outline; the product choices, delivery checkpoints, layouts, and sync design above are proposed implementation decisions. Source metadata reviewed on 2026-10-22. Institution/review articles are useful for patient education, but do not establish individualized physiological timing.

- **S1:** Anton et al., [Flipping the Metabolic Switch: Understanding and Applying Health Benefits of Fasting](https://pmc.ncbi.nlm.nih.gov/articles/PMC5783752/), *Obesity*, 2018. General fuel-use physiology and variation in metabolic-switch timing.
- **S2:** NIDDK, [Your Digestive System & How It Works](https://www.niddk.nih.gov/health-information/digestive-diseases/digestive-system-how-it-works). Digestion and absorption across organs.
- **S3:** Johns Hopkins Medicine, [Intermittent Fasting: What Is It, and How Does It Work?](https://www.hopkinsmedicine.org/health/expert-qa/intermittent-fasting-what-is-it-and-how-does-it-work), updated April 7, 2026. Schedules, drinks, suitability, and caution about longer fasts.
- **S4:** Mayo Clinic, [Intermittent fasting: What are the benefits?](https://www.mayoclinic.org/healthy-lifestyle/nutrition-and-healthy-eating/expert-answers/intermittent-fasting/faq-20441303), March 8, 2025. Uncertainty about long-term benefits and suitability.
- **S5:** NIDDK, [Fasting Safely with Diabetes](https://www.niddk.nih.gov/health-information/professionals/diabetes-discoveries-practice/fasting-safely-with-diabetes), August 26, 2020. Medication, glucose and dehydration risks and need for individualized care.
- **S6:** NICE CG32, [Nutrition support for adults: recommendations](https://www.nice.org.uk/guidance/cg32/chapter/Recommendations), particularly 1.4.5–1.4.8. Clinical context for reintroducing nutrition after prolonged low/no intake; this is not a consumer fasting protocol.
- **S7:** NIDDK, [Low Blood Glucose (Hypoglycemia)](https://www.niddk.nih.gov/health-information/diabetes/overview/preventing-problems/low-blood-glucose-hypoglycemia). Serious low-glucose symptoms.
- **S8:** NHS, [Fainting](https://www.nhs.uk/symptoms/fainting/). Urgent-help symptoms, including fainting with chest pain.
- **S9:** Motion, [Create accessible animations in React](https://motion.dev/docs/react-accessibility). Reduced-motion handling using the installed `framer-motion` API.
