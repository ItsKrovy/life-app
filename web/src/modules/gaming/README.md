# Rise of Kingdoms

The Gaming module at `/gaming` includes commander investments, gear and speedups.
All three use the existing `gaming/data.json` document and `gamingStore`, including
its cache, conflict handling, debounced saves and Pusher document invalidations.
The Windows app hosts this same web UI. Android's native screen has no gaming
document consumer or writer; mobile browsers use the same module.

## Speedup screenshots

Open **Speedups** and upload, drop or paste a PNG, JPEG or WebP screenshot with
Ctrl+V / Cmd+V. The English **Speedup Type / Total Duration** table is supported.
Images stay on the device; only reviewed minute totals, snapshot timestamps and
spending flags are saved. Missing values remain blank, and manual entry is available. New
snapshots record absolute stock, rather than adding stock to previous totals.
Deleting the newest snapshot restores the preceding current inventory.

Recognition uses Tesseract.js 7 with `OEM.TESSERACT_ONLY`: the classic engine,
without the LSTM/neural engine or an AI service. Image processing in canvas
isolates light text, and spatial rows associate category labels with totals. An
unreadable total is retried as a cropped numeric line. **Speedup** on its own is
the Universal category. The review step is required because OCR can make mistakes.

`scripts/prepare-speedup-ocr.mjs` runs before development and production builds.
It copies the pinned worker, classic cores and English language data into
`public/ocr/speedups-v1/`, so runtime recognition makes no CDN requests. These
generated files are ignored by Git. Update the script's version guard and asset
URL together when upgrading OCR dependencies.

## Daily statistics

The first recorded snapshot is the starting inventory. After spending speedups,
upload the new totals and turn on **Flag as spending** during review, or expand
the saved snapshot in history and turn on its flag. This checkpoint updates
inventory but excludes the entire change from the previous snapshot from Net
gain, daily gain and averages. Earlier gains remain, and subsequent gains count
from the checkpoint's new stock. Removing the flag counts that change again.
Save a snapshot before spending if you want to retain gains earned since your
last upload; a screenshot alone cannot separate earning from spending.

Gains accumulate between every pair of snapshots before grouping by date, so
same-day gains before and after spending are retained. Unflagged spending still
appears as a decrease. Each observed date in Asia/Ulaanbaatar uses its final stock.
The earliest snapshot remains the baseline even when more snapshots are added
on the starting day. Unobserved dates are not filled with invented values.

Training, healing, and universal have prominent inventory tiles and separate
gain and daily-average summaries. Building and research stay secondary. Types
are never combined into one total.

The shadcn data table uses TanStack Table for sorting and pagination, and filters
by individual category, starting with training. For each date it shows stock,
gain since the previous observed date, Net gain since the starting snapshot,
and average daily gain:

`Net gain excluding spending checkpoints / calendar days since the starting date`

For example, 400 days at the start and 410 the following day produces 10 days
gained and an average of 10 days per day. With no elapsed calendar day, the
average is unavailable. Deleting the starting snapshot moves the baseline to
the earliest remaining snapshot.

The fixture in `tests/fixtures/rok-speedups.png` is the supplied screenshot.
Browser coverage exercises actual classic OCR through upload and Ctrl+V,
reviewed persistence, reloads, remote refresh, table controls and narrow layouts.
