# New My Personal Space module

Copy this folder to `src/modules/<id>/`, rename the exports, then register it.

```
src/modules/<id>/
  module.ts     # required — metadata + Page + hydrate
  page.tsx      # required — what /<id> renders
  widget.tsx    # optional — home-hub card
  lib/
    types.ts
    store.ts    # createModuleStore({ blobPath: "<id>/data.json", ... })
```

Then open `src/modules/registry.ts` and append the module to `modules`.

Do **not** add a new file under `src/routes/`. `/<id>` is already routed.

Do **not** write to another module’s storage prefix.

If this module should move money into savings, call
`applySpendTransfer` / `removeSpendTransfer` from
`@/modules/savings/lib/bridge` — do not edit the planner store directly.
