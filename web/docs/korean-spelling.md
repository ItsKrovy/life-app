# Korean practice spelling

The `/korean` scratch sheet checks individual Hangul words with Hunspell in a
page-owned Web Worker. It does not evaluate sentence grammar, call a spelling
service, suggest replacements, or change answers. The existing local practice
store and copy output retain the exact text. Weekly grades and Pusher are not
involved. The desktop webview uses this same page; the native Android Korean
screen currently contains weekly grades, not the scratch sheet.

Checks debounce for 250 ms and pause during IME composition. Results from old
values are discarded. A transparent, non-interactive mirror draws red wavy
underlines over the native textarea and tracks its wrapping, scrolling, and
resizing. A screen-reader description lists possible misspellings. Dictionary
failures leave editing available and expose a retry button.

The dictionary understands attached particles and conjugations. An invalid
word form may be flagged; a real word used incorrectly in a sentence will pass.
Names can produce false positives. Mixed-script tokens, digits, incomplete
jamo, and tokens longer than 64 syllables are skipped.

`npm run dev` and `npm run build` prepare versioned, gzip-compressed static
dictionary files from the pinned `dictionary-ko` dependency (about 830 KiB).
Generated files are ignored by Git. The worker handles both gzip bytes and
responses already decompressed by HTTP. The service worker caches these static
assets for subsequent offline visits. No answer text is sent in a request.

Vite selects the CommonJS builds of `hunspell-asm` and its loader because their
legacy ESM builds call namespace imports as functions. The engine stays out of
the main page bundle and loads only while the practice page is mounted.

Licenses and upstream source links are served at
`/licenses/korean-spelling/README.txt`. Keep those notices and the worker's
versioned URLs in sync when updating the dictionary dependency.

Checks:

- `npm run typecheck` and `npm run build`
- `node --import tsx --test src/modules/korean/lib/spelling.test.ts`
- `npx playwright test tests/korean-practice-ui.spec.ts`
- Production browser smoke: underlines at desktop and phone widths, then reload
  offline after the service worker has cached the worker and dictionary files.
