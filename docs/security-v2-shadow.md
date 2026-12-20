# Encrypted copies in the isolated Life pilot

Security V2 sign-in shipped in Life v3.0.0. The encrypted copy is a separate rehearsal. In the regular Android app the device key protects the pending queue, HTTPS protects transport, and the Vercel handler receives readable bank SMS. The handler can derive and store the balance. A password change, a trusted device or an unlocked pilot vault does not change that production data path.

The pilot keeps a readable **synthetic** source for comparison. A client encrypts a complete copy under its unlocked vault key. Only the new shadow tables and client shadow files are expected to contain ciphertext. None of the actions below migrates a live account, removes a legacy copy, changes signing trust or authorizes deployment.

## Run a disposable rehearsal

Use Linux or WSL with Bubblewrap and user namespaces. Start in the repository root with the existing lab and Web dependencies. Keep production credentials and dotenv files out of the test environment. The launchers check namespace separation, the actual PostgreSQL destinations and the pilot identity. Never substitute a remote URL if a check fails.

```bash
npm --prefix security-v2 run test:isolation
npm --prefix security-v2 test
npm --prefix security-v2 run test:issuer
npm --prefix security-v2 run test:interop
npm --prefix security-v2 run test:staging
npm --prefix security-v2 run pilot -- shadow-example01
```

Use a fresh name matching `shadow-[a-z0-9-]{8,23}` for each run. In another terminal, use the same name and wait for the issuer and hub to report readiness.

```bash
npm --prefix security-v2 run pilot:sms -- late shadow-example01
npm --prefix security-v2 run pilot:shadow -- shadow-example01
npm --prefix security-v2 run pilot:smoke -- shadow-example01
```

The late SMS scenario seeds the regular synthetic ledger. It does not exercise the physical Android receiver. The shadow smoke test creates a vault on a disposable account, discards the first successful write response, retries, checks the encrypted local cache, previews a command, locks, and opens the saved copy from a clean Chromium context using the independent recovery key. It also obtains synthetic Windows and Tauri grants through the issuer, checks competing writes across all slots, revokes the Windows grant, restores from the remaining client and verifies that the original documents never changed. These are HTTPS protocol checks. Native UI, OS key storage and live Pusher delivery require separate acceptance. The smoke test refuses an existing vault. Its generated recovery input is temporary. Use a different pilot for manual recovery and save the two recovery factors separately outside Git. Stop the launcher with Ctrl+C. The [pilot guide](security-v2-review.md#isolated-developer-environment) describes retained state.

## Data paths and access

The pilot has one owner per isolated pair of databases. `GET /api/security-v2/shadow-source` reads the source in one query. It fails if the current document registry and [ordered inventory](../security-v2/shadow-paths.json) disagree or an unknown path exists. Clients reject missing, duplicate, reordered or malformed slots. Each slot is a pair of the path and the original PostgreSQL JSON text. An absent document has a null slot. JSON text containing the value null remains distinguishable from absence. This preserves exact numeric text and unknown fields in the stored copy.

| Source and classification | Data to protect and behavior while locked |
| --- | --- |
| `spend/data.json`, `finance/data.json`, `spend/salary-logs.json` | Bank observations, derived daily balances, transactions, expenses, cycle archives, wages, income, loans, transfers and allocation state can reveal one another. Defer financial calculations until unlock. |
| `state/planner.json`, `subscriptions/data.json`, `electricity/data.json` | Savings, deposits, rates, bill schedules, payments, account references, meter readings and home activity. Keep detailed reminders and totals inside the unlocked client. |
| `spend/logs.json`, `spend/summary.json`, `spend/steam-wishlist.json` | Action history, amounts, achievements, price alerts and purchase interests. A deletion in the new copy does not erase earlier history. |
| `fasting/data.json`, `notes/data.json` | Health intervals, goals, text and history. A future background reminder needs a separately agreed minimum time signal. File bodies and attachments outside these documents need their own migration. |
| `desktop/data.json`, `status/data.json` | Device identities, schedules and home or computer activity. Do not authorize remote control from an encrypted copy. Keep live authorization and safety checks independent. |
| `quick-command/data.json`, `life-inbox/data.json`, `ai/data.json` | Commands, replies, prompts, generated content and report excerpts may repeat other records. The pilot sends none of this to AI, email or notification providers. |
| `gaming/data.json`, `movies/data.json` | Personal activity, preferences and watch history. No background access to the protected copy is needed. |

All 18 slots move together. This is document coverage. Each module's real editing, offline conflict, notification, deletion, restore and multi-device workflows still need product acceptance. The primary stores below retain their existing protections.

- The OS SMS inbox, external relays, old WorkManager entries, held messages, balance refresh, API request bodies and server-side SMS processing may contain the original text. Verify sender and device binding again after an enrollment change. Review mobile backup, diagnostics, task previews and notification history.
- Check browser module caches, bases, pending writes, legacy `finance-app:app-data`, summaries, action logs, exports, service workers and downloads. Check Android snapshot files, the WPF workspace and background projection, Tauri native cache and WebView data. Inspect local-only experiments separately. They are outside the document registry.
- Check PostgreSQL `documents`, `files`, `document_replicas`, coordinator heads, retained receipts, retries and previous generations. Include Supabase, D1, Vercel Blob, staging copies, snapshots, archived exports and any point-in-time recovery windows. The pilot makes no changes to these providers.
- Include report runs and rendered payloads, cron projections, API snapshots, historical compact events, inbox reminders, AI prompts and responses, sent email, mailbox copies, webhook retries, diagnostics and any independently configured backup. Never log payloads, include private values in a notification or export records for debugging. See the [historical dependency map](security-v2.md#balance-dependency-map).

## Format, retries and recovery

The verified launcher creates `life_shadow_v1` and `life_shadow_sms_v1` only in the isolated application database. The hub requires a V2 session. Browser writes require the same origin. Native writes require a bearer grant. Only an active Android device can append an SMS. The three shadow endpoints are unavailable outside the synthetic runtime. The legacy document and coordinator allowlists exclude this history.

- Version 1 uses the existing AES-256-GCM implementation and fresh nonces. The authenticated context includes the owner's vault UUID, purpose `document`, key epoch, revision, and a SHA-256 record identifier over the versioned header, kind, record ID, operation ID, predecessor, random batch ID, zero-based position and total count. Reordering, omission within an envelope, chunk substitution or a wrong account fails verification. Each workspace fits at most 64 parts of 65,536 bytes. Browser storage may fill sooner.
- Visible metadata includes routing kind and record ID, version, epoch, revision, operation and batch IDs, predecessor digest, ciphertext lengths, nonces, tags, timing, sequence and delivery status. The digest is SHA-256 over the encoded parts joined with a newline. Paths and document contents are inside the workspace ciphertext. The server still sees authenticated device and network metadata. It cannot validate the client's GCM tags.
- The manual **Шифрлэсэн хуулбар шалгах** action reads and authenticates the current head, compares it with the source, and saves a new revision only for a difference. The last verified encrypted snapshot is the base. A pending candidate is saved before POST. The server serializes revision checks and accepts an identical operation replay. Each client verifies the receipt and reads back the specific revision before clearing its pending copy. A conflict retains that copy. There is no automatic merge or discard. Preserve both versions for review. An old client cannot write the shadow tables through its regular document endpoint.
- A cached head detects a rollback or broken predecessor chain on that device. A clean device still needs an independently trusted current head to detect a server replaying an entire older valid history. Individual encrypted SMS authenticate their contents, not completeness of the inbox. An authorized malicious writer can cause a denial of service. These limits preclude cutover.
- With a separately configured [private realtime pilot](security-v2-review.md#separate-realtime-acceptance), a committed row retains a pending delivery until publication succeeds. Subsequent authenticated shadow requests retry pending deliveries. The private device event carries only `pathname` set to `vault/shadow.json` and the operation ID. WPF, Android and Tauri coalesce invalidations and recheck while unlocked. A refresh never commits a pending edit. The Web portal checks on unlock and manual review. When another same-origin hub tab has the private subscription, it also sends a content-free refresh through BroadcastChannel. The portal closes that channel on lock. The browser fixture simulates this local signal and checks that it makes no shadow POST. There is no background polling, guaranteed retry in an idle pilot or proof of live Pusher delivery from a database test.
- The issuer test exports durable owner and deployment rows to an owner-only temporary file, verifies the digest and imports into a clean database with the same external issuer setup and state key. No session, device or challenge is restored. It checks an abandoned replacement, two concurrent replacements, a discarded response, stale attempts and recovery of the encrypted marker with both wraps. After an ambiguous response, establish which credential works through fresh sign-in before attempting another change. The separate storage fixture exports the two encrypted tables, checks for synthetic markers, restores a second PostgreSQL copy and rejects corruption. Neither exercise restores a production backup.

## Unlocked processing

On Android the opt-in **Банкны SMS-г шифрлэж илгээх** action applies to bank messages in the isolated build. The existing sender, permission, capture, enrollment and origin checks still apply. The outbox uses the device Keystore while offline or locked. An unlocked worker parses supported Golomt and TDB formats, checks integer hundredths, then encrypts the text, timestamp, date, direction, amount and balance in one envelope. It retains the exact envelope and operation ID across retries. Invalid protected messages are held. The regular balance-refresh upload is suppressed while enabled. Returning to ordinary mode permits a future inbox reread over the ordinary relay. Electricity messages and external relays have separate paths.

WPF shows the latest protected SMS balance in the unlocked dialog. The Web portal re-parses the observations, checks their values and applies the existing deduplication, late-arrival, bill and expense rules in memory. Bank observations retain hundredths. Existing expense rounding rules remain in effect. The browser compares ledger values and report totals against a second calculation from the original source. It computes the last completed week and lifetime summary on explicit review, stores the report encrypted locally and clears visible results on lock. A locked or offline client defers review. Missed weeks are not automatically dispatched. There is no external delivery, paid API call, provider retry or AI consent in this path.

**Команд турших** previews a single expense, meter reading, bill match against current expenses, tracking toggle or help request against the last checked browser copy. The preview neither persists nor submits the command. Production command writes, archive matching, scheduled calculations, email delivery, AI consent and native report parity need further implementation before any source can switch to ciphertext.

## Acceptance and production gates

1. Follow the repository's [isolated Windows instructions](../AGENTS.md#isolated-windows-testing-in-hyper-v). Keep the clean checkpoint and isolated switch. Use a separate authorized Android test device and a second authorized subscriber for revocation. Never send a credential in chat. Check unlock, automatic lock, sleep, background, revocation, offline edits, upgrades, late and duplicate SMS, missed events and reconnects. Compare all 18 modules from another device and repeat clean recovery.
2. Keep account recovery and vault recovery independent. Losing all usable wraps can permanently lose access. Replacing login credentials or revoking a device cannot revoke a copied key. For suspected key exposure, isolate access, preserve evidence, and obtain approval for a new random vault key and recovery material. Re-encrypt and verify every record, pending copy, attachment and retained generation under the next epoch before retiring any required key. Only laboratory tests exercise epoch changes. The live pilot accepts epoch 1.
3. Before a real migration obtain independent protocol and client review, verify signed builds and rollback compatibility, agree on backup retention and deletion, inventory deployed copies, and obtain explicit approvals. Freeze writers, reconcile pending edits, pin a verified head outside the service and prove a fresh backup restores. Keep older writers disabled throughout cutover. Do not roll back to an issuer that ignores vault approval or restores revoked grants. If verification fails, keep writes frozen and use only an approved compatible restore point.
4. Approve external disclosures separately with the exact fields, destination, purpose and retention visible to the owner. Keep notifications generic, sanitize operational logs and test retries and revocation. Production vault creation, authentication policy changes, real data migration, deletion, legacy retirement, signing changes and release each remain outside this rehearsal.
