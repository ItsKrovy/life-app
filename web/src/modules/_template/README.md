# Шинэ Миний хувийн орон зайн модуль

Энэ хавтасыг `src/modules/<id>/` руу хуулбаруулж, экспортын нэрийг өөрчилж, дараа нь бүртгэ.

```
src/modules/<id>/
  module.ts     # required — metadata + Page + hydrate
  page.tsx      # required — what /<id> renders
  widget.tsx    # optional — home-hub card
  lib/
    types.ts
    store.ts    # createModuleStore({ blobPath: "<id>/data.json", ... })
```

Дараа нь `src/modules/registry.ts` нээж, модулийг `modules` дээр хавсаргана.

`src/routes/`-ийн доор шинэ файл нэмэхгүй байх. `/<id>` аль хэдийн чиглүүлэгдсэн байна.

** өөр модулийн хадгаламжийн префикс рүү бичихгүй байх.

If this module should move money into savings, call
`applySpendTransfer` / `removeSpendTransfer` from
`@/modules/savings/lib/bridge` — do not edit the planner store directly.
