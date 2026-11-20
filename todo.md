# Life App UI backlog

Updated 2026-11-20.

Life uses shared shadcn/ui components, the Radix Nova preset, Tailwind theme
variables, and Lucide icons in the web workspace. Windows displays that workspace
in its main window. Android uses native Compose. Improve the flows below in
small changes, using the library guidance in [web/AGENTS.md](web/AGENTS.md).

## Next changes

- [x] Use cmdk for workspace search. Keep shortcuts to Transactions, Salary Logs,
  the monthly savings plan, Korean grades, the heater schedule, and weather.
- [x] Standardize feedback for one-off actions, starting with copy and export.
  Use Sonner for feedback that can disappear. Keep save and sync status, field
  errors, and actions that require a response beside the relevant controls.
- [ ] Review mobile navigation and finance editors at narrow widths. Keep a
  shadcn/Radix dialog for simple panels. Evaluate a Base UI drawer for a flow
  that needs swipe dismissal or snap points. Compare Vaul if its gestures fit
  the flow and its maintenance status is acceptable for that use.
- [ ] Try NumberFlow on a single live dashboard value, such as a fasting
  countdown. Check readable units, digit alignment, hydration, and reduced
  motion before using it on financial totals.
- [ ] Polish the Transactions filters, list loading, and empty results with
  shared shadcn components. Apply the same patterns to Salary Logs and the
  monthly savings plan where they help.
- [ ] Review keyboard, touch, and long-form editing in Notes checklists, Korean
  practice and weekly grades, Bills, and the heater schedule. Check that drafts
  and input focus survive saves, sync, and validation failures.
- [ ] Compare targeted patterns from Beautiful UI, RareUI, Magic UI, Aceternity
  UI, and 21st.dev when a flow needs a better control or visual treatment. Use
  the selected component with Life's tokens and test it in context.

## Verification for each change

- Check keyboard focus and dismissal, touch targets, light and dark themes,
  narrow layouts, zoom, and reduced motion. Confirm that actions and values
  remain usable during hydration and when animations are disabled.
- Keep animation local to the interaction. Use CSS for simple transitions and
  the existing Framer Motion where layout or gestures benefit. Keep financial
  calculations, formatting, and save/validation state in the owning module.
- Preserve route URLs, browser history, drafts, and the existing document sync.
  Check web, Windows, and Android consumers when a shared flow or data changes.
- Run the web unit suite, typecheck, and focused browser tests. Use the existing
  Android test and signed APK workflow for native changes.
