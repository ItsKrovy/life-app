# Life UI transition — GSAP components and animations

New implementation plan, prepared 2026-10-04 after the Korean feature implementation.
The previous todo is preserved in `web/docs/korean-original-spec.md`; integration,
setup, recovery, and outstanding live/device release checks are in
`web/docs/korean-learning.md`.

## Objective and scope

Transition the whole existing Life UI to a coherent component system with polished,
GSAP-driven web animations. Build on the current Life 02 visual identity and make
navigation, cards, forms, charts, loading states, and feedback feel consistent.
Keep TanStack Start/Router, React, native Kotlin/Compose, existing modules, and
existing deployments. This is a UI transition, not another app or backend rewrite.

GSAP supplies animation tools; the project must supply its own reusable visual
components. On web, use `gsap` and `@gsap/react`. Android remains native: translate
shared visual/motion specifications into Compose animation APIs rather than adding
GSAP JavaScript or a WebView. Both clients should feel like the same product while
retaining their platform conventions.

Cover every user-facing surface:

- Web shell, Home, login, theme switch, navigation, storage/sync/conflict indicators,
  loading/error/empty states, dialogs, and shared primitives.
- Finance navigation; Spend dashboard, expenses, planning controls, analytics,
  summary, achievements, logs, settings, and all financial forms/cards.
- Savings balances, projection chart, controls, foresee/playground, and files.
- Bills/subscriptions editors, service-period controls, FX warnings, advice, and
  reminders; Status schedules and heater controls.
- Korean Daily, Weekly, Playground, History, Settings, draft/conflict states,
  generating/grading states, feedback, results, and confirmations.
- Android setup, shell/Home, Spend, Activity/logs, Savings, Korean, Settings,
  permission/reminder states, dialogs, and relevant notification visual polish.
- The module template so future features inherit the finished component system.

## Guardrails

- React/Compose own data, values, validation, visibility, focus, and interaction.
  Animations present state; they do not determine eligibility, persistence,
  completion, grades, financial calculations, or authorization.
- Preserve all existing routes, typed TanStack Link parameters, session/mobile
  authentication, document authority, quarter-hour sync, SMS handling, alarms,
  sealed exams, local/server draft distinction, and protected learning storage.
- Keep useful content visible before hydration and with animation disabled.
  Korean private content must remain absent from SSR and service-worker caches.
- Inputs keep their identity, selection, composition state, and local drafts when
  tabs switch or server updates arrive. Do not remount a form for a transition.
- Respect reduced motion, keyboard focus, screen readers, contrast, and touch
  targets. Financial values and final grades remain available immediately.
- Animate mainly transforms and opacity. Avoid long delays, forced scroll,
  dashboard pinning, full-list stagger on refresh, or perpetual decorative motion.
- Each animated property has one owner. Migrate existing Framer Motion usage
  deliberately; do not run Framer Motion and GSAP on the same element/property.
- No publishing is needed merely to review the transition. Use local builds and
  previews; preserve the existing release/signing workflow when shipping.

## 1. Inventory and visual specification

- [ ] Read `rules.md`, `web/AGENTS.md`, the existing shell/components/styles,
      `web/src/modules/{types,registry}.ts`, and the current Android theme/screens.
- [ ] Inventory every page/component, CSS namespace, dialog, animated property,
      focus behavior, and loading/error state. Record routes and owners in
      `web/docs/ui-transition.md`.
- [ ] Capture desktop, phone, light, and dark baselines for each major flow.
      Include long expense lists, empty data, sync conflicts, pending Korean jobs,
      partial drafts, completed lessons, and sealed exams.
- [ ] Define typography, spacing, surfaces, borders, accents, icon sizes, density,
      chart styling, and interaction states from the current Life 02 palette.
      Preserve readable Hangul and financial-number alignment.
- [ ] Define a shared motion vocabulary: short press/hover feedback, restrained
      card entrance, section/tab transition, dialog entrance, new-row highlight,
      progress update, and saved/error feedback. Start around 120 ms for small
      interactions, 240–280 ms for normal changes, and at most 450 ms for emphasis.
      Tune from actual device measurements.
- [ ] Document reduced-motion equivalents and which updates remain immediate.
      Specify native Compose equivalents alongside the web motion presets.

Deliverable: a complete surface inventory and reviewable visual/motion spec before
changing all screens.

## 2. Shared web motion foundation

- [ ] Add `gsap` and `@gsap/react` through the existing web package/lockfile.
      Recheck current official integration guidance when implementing.
- [ ] Create `web/src/lib/motion/` for client-safe registration, named duration/
      easing presets, reduced-motion media handling, and common cleanup utilities.
- [ ] Use scoped `useGSAP` contexts and stable refs. Use `contextSafe` for delayed
      or event-created animations. Revert contexts, media queries, listeners,
      timers, and ScrollTriggers on unmount and relevant dependency changes.
- [ ] Build reusable presentation wrappers under `web/src/components/motion/`,
      for example `PageEntrance`, `StaggerGroup`, `AnimatedPresence`,
      `ExpandableSection`, and `UpdateHighlight`. Keep accessible primitives
      under `components/ui/`; motion wrappers compose those primitives.
- [ ] Define explicit contracts for optional animation, reduced motion, async
      content arrival, interrupt/reverse, mount/unmount, and route changes.
      Avoid one giant global selector/timeline controlling all modules.
- [ ] Add ScrollTrigger only where an offscreen section benefits from a once-only
      reveal. Ordinary navigation, cards, dialogs, and form feedback should not
      require scroll plugins. Refresh measurements after fonts/layout settle.
- [ ] Establish a local component preview route through an existing module or
      a development-only fixture. Show rest/hover/focus/disabled/loading/error
      states, rapid interactions, and reduced motion. Do not seed real progress.
- [ ] Add focused checks for cleanup, rapid route changes, reduced motion, and
      preserving visible content during hydration.

Deliverable: a small motion layer that is safe in TanStack Start SSR and reusable
across all pages without coupling animation to business rules.

## 3. Shared visual components and shell

- [ ] Normalize theme tokens and shared primitives: Button, Input, Card, Dialog,
      Tabs, Switch, labels, badges, empty/error/loading states, list rows, and
      section headers. Replace scattered hardcoded colors with reviewed tokens.
- [ ] Apply motion to buttons/tabs/dialogs without taking focus management or
      keyboard behavior away from existing Radix primitives.
- [ ] Migrate login and loading/error shells, then the sidebar, mobile navigation,
      breadcrumbs, theme switch, Home cards, and storage/conflict indicators.
- [ ] Implement route/section transitions using a stable content container.
      Respect TanStack navigation/loading state and preserve scroll restoration.
      Browser back/forward and direct entry must work without double entrance.
- [ ] Keep status/sync transitions quiet. Realtime updates should highlight only
      changed content, not replay the page entrance or produce false success.
- [ ] Validate the shell at 320/390 px, tablet, and desktop widths in both themes.
      Check focus order, labels, clipping, touch targets, and sticky headers.

Deliverable: the shell and shared components establish the finished UI language
before feature-by-feature migration.

## 4. Finance, Spend, Savings, and Bills

- [ ] Migrate Finance navigation and Spend dashboard hero/stat cards, budget bars,
      survival/advice, loans, wishes, self-tax, and collapsible planning sections.
- [ ] Migrate expense/revenue/bill editors and destructive confirmations. Animation
      must not affect validation, submit idempotency, pending buttons, or draft loss.
- [ ] Migrate expense lists, summary/achievements, analytics, and permanent logs.
      Use stable row keys and a small new-row highlight. Bound animation work for
      long lists; do not stagger hundreds of historical records.
- [ ] Migrate Savings balance cards, controls, foresee/playground, projection
      charts, account-copy feedback, and file upload/export states.
- [ ] Replace Framer Motion in Savings `balance-card.tsx` and `foresee-panel.tsx`
      after interaction/exit behavior matches. Remove the dependency only after
      an import audit confirms no remaining consumers.
- [ ] Decide how Recharts animations coexist with the motion layer. Let the chart
      own its geometry; GSAP may animate its container. Never tween finance state
      or alter authoritative number formatting to make a counter look smooth.
- [ ] Migrate subscriptions service-period controls, FX warnings, spend advice,
      bill lists, and reminder/editor states.
- [ ] Replace the legacy `.spend-module` styling incrementally. Retire obsolete
      rules only after all consumers migrate and visual checks pass.
- [ ] Recheck offline/sync conflict behavior, financial mutations, real-time
      expense updates, charts, exports, and settings after each group.

Deliverable: all financial surfaces use the shared component system and motion
presets while retaining their existing calculations and persistence.

## 5. Status and Korean

- [ ] Migrate Status schedules, heater indicator/controls, editing feedback, and
      timer-driven visual changes. Local countdowns must not cause extra requests.
- [ ] Break the Korean page into reusable dashboard, activity, word/concept,
      question/feedback, result, history, and settings components as needed.
- [ ] Animate word-card entrances and question/feedback changes gently. Keep
      Hangul readable, input composition uninterrupted, and saved answers visible.
- [ ] Add clear generation/grading/loading transitions, saved confirmation, and
      result presentation. Backend status remains authoritative; an animation
      callback must never finish a lesson or seal an exam.
- [ ] Keep conflict resolution, model override, reveal assistance, expired content,
      deletion confirmation, and sealed-exam states explicit and accessible.
- [ ] Preserve hidden-answer boundaries during transitions: outgoing/delayed
      elements must never display private rubrics or unfinished exam feedback.
- [ ] Re-run the Korean transaction suite and desktop/phone UI checks, including
      refresh during edits, pending jobs, rapid tab changes, and reduced motion.
- [ ] Update the module template to demonstrate the shared visual/motion approach.

Deliverable: every remaining web module uses the same component and animation
language, including asynchronous and sensitive learning flows.

## 6. Native Android parity

- [ ] Map reviewed visual tokens into the Compose theme and reusable components
      (`LifeCard`, tabs, buttons, labels, fields, progress, loading/error states).
- [ ] Create shared Compose motion presets matching the web intent using native
      transition APIs. Account for the platform animation scale/reduced motion.
- [ ] Migrate setup, shell/navigation, Home, Spend, Activity/logs, Savings, Korean,
      and Settings incrementally. Preserve ViewModel/StateFlow and coroutine logic.
- [ ] Keep focused fields and IME/Hangul composition stable through transitions.
      Ensure long text, phone accessibility font sizes, and gesture navigation fit.
- [ ] Align permission/reminder UI and notification styling with the shared system
      without disturbing bill/SMS/quarter-hour work or notification destinations.
- [ ] Test pending/failed/offline states, cold/warm notification entry, rapid tab
      changes, settings changes, and resumed local/server draft conflicts.
- [ ] After every mobile change, run unit tests and rebuild the signed Firebase
      release APK using the existing signing identity, as required by `rules.md`.
      Verify the Play flavor still excludes the self-update implementation.

Deliverable: the native app has visual/motion parity while remaining fully native.

## 7. Performance, accessibility, cleanup, and release

- [ ] Run web unit/integration tests, typecheck, production build, and browser checks.
      Add browser coverage for shared animations only when it checks behavior
      such as focus, cleanup, drafts, navigation, or reduced motion.
- [ ] Measure frame pacing and interaction responsiveness on a mid-range phone.
      Keep animation-driven layout shifts negligible; do not animate large DOM
      groups or retain infinite loops on hidden/unmounted screens.
- [ ] Repeat route navigation and opening/closing dialogs at least twenty times.
      Check that timelines, ScrollTriggers, listeners, memory, and timers do not
      accumulate and that scroll/focus state returns correctly.
- [ ] Verify keyboard-only use, focus indicators/traps, screen-reader names,
      reduced motion, zoom, contrast, light/dark mode, and offline recovery.
- [ ] Audit remaining legacy classes and animation imports. Remove obsolete
      Framer Motion usage/styles only when parity is confirmed. Ensure GSAP does
      not pull server-only learning or provider code into client bundles.
- [ ] Run Android unit tests, signed release build, physical-device interaction/
      reminder/deep-link checks, and APK signature verification.
- [ ] Update architecture/component documentation and release notes. Use the
      existing Vercel and GitHub/Firebase release paths when authorized to publish.
      Backend/storage changes are outside this UI transition unless a concrete
      regression requires a separately reviewed fix.

## Completion criteria

The transition is complete when every listed surface uses the shared visual
system, all web motion runs through the GSAP layer or a documented chart/CSS
exception, native Android has matching motion intent, reduced motion is fully
usable, navigation/dialog cleanup has no leaks, forms/drafts remain stable,
financial and learning behavior passes regression checks, and the signed Android
release artifact is built with the existing key. Track any live/device verification
separately rather than treating local screenshots as production validation.

## Official implementation references

- [GSAP React integration and cleanup](https://gsap.com/resources/React/)
- [Media queries and reduced motion](https://gsap.com/docs/v3/GSAP/gsap.matchMedia()/)
- [ScrollTrigger](https://gsap.com/docs/v3/Plugins/ScrollTrigger/)

Follow this repository's TanStack conventions when applying framework-agnostic
examples; do not add Next.js `use client` / `use server` directives here.
