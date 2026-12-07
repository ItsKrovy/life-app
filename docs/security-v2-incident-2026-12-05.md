# Production financial data incident on December 5, 2026

## What happened

The Security V2 HTTPS pilot accepted fictional bank SMS requests and wrote them through the live production storage coordinator. The reports that financial testing was isolated were incorrect. Production served the fictional bank balance and a fictional debit from persistent storage.

The old launcher ran Web from the regular checkout. It supplied a local `DATABASE_URL` and a synthetic SMS credential. Vite's `envDir: false` was already present for the affected runs. Nitro's Vite plugin independently called its dotenv loader for `.env`, `.env.local` and mode-specific variants. The loader kept values already present and filled missing ones from `web/.env`. In particular, it filled `DOCUMENT_STORAGE=coordinator`, the production coordinator URL and credential, and production provider settings. The Web server accepted the local credential at `POST https://localhost:8791/api` and wrote the SMS result using the live coordinator. The local database URL never determined that write's destination.

The actual `web/.env` configured `DATABASE_URL`, `DOCUMENT_STORAGE`, `COORDINATOR_URL`, `COORDINATOR_SECRET`, `REPLICA_URL`, `REPLICA_SECRET`, `REPLICA_NAMESPACE`, `STORAGE_NAMESPACE`, `BLOB_READ_WRITE_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and all four `PUSHER_*` settings. Email and AI settings were also present. Git history and the original launch and fixture commands were compared with persisted revisions. No production restore or migration rehearsal accounted for either accepted write. Installed production clients read their ordinary production service, where the contaminated data was already present.

## Timeline

Times are in Asia/Ulaanbaatar.

| Time | Event |
| --- | --- |
| Dec 5, about 03:58 and 04:01 | Earlier D1 and Supabase backups captured the clean state. |
| 04:54 | The prior HTTPS pilot started from the regular Web checkout with Vite's dotenv loading disabled. |
| 05:03:35 | The duplicate-debit fixture command started. |
| 05:03:46 | The coordinator accepted spending revision 286. The second delivery of the same SMS was deduplicated. |
| 05:19:11 | The original pilot integration was committed as `71e5ea9`. |
| 05:19:31 | The late-debit fixture command started. |
| 05:19:39 | The coordinator accepted spending revision 287. The late receipt entered bank history. |
| 08:59 | Stopped the restarted staging systemd unit and preserved its configuration, journal, listener inventory and local databases. The old development and HTTPS pilot listeners were already absent. |
| 09:02 | Verified fresh encrypted pre-repair backups and coordinator metadata. |
| 09:11 | After owner approval, executed the targeted repair. All coordinator effects drained before the final readback. |

## Confirmed impact

| Surface | Findings |
| --- | --- |
| Bank receipts | `sms:530ea75e` and `sms:78b760c0` matched the exact fixture SMS, direction, dates and derived identifier. Both were fictional café debits. |
| Expenses | One linked expense, `0ce6f330-8045-4988-b082-85e03237a1a5`, reached the active list. The repeated delivery did not create a second expense. The late receipt only affected bank history. |
| Balance and budget | One December 5 daily balance, the latest reported balance shown to users, the live cycle baseline and the derived missing-amount state were affected. |
| Lifetime summary | Two revisions reflected the incident. Rebuilding from clean spending data changed 16 derived fields. |
| Activity | Six incident entries carried synthetic receipt or derived data. One otherwise genuine duplicate-observation entry carried an incorrect derived remaining amount. |
| Production storage | The coordinator held affected heads for `spend/data.json`, `spend/summary.json` and `spend/logs.json`. D1, Supabase and Vercel Blob held matching copies. The production preference order puts D1 first. Historical provider acknowledgements were unavailable. |
| Realtime and notifications | Pusher was configured and the coordinator delivery queue drained. The effect path publishes document invalidation and, for an expense addition, the compact notification. Historical per-device delivery receipts were unavailable. Report run, email event and AI usage records did not change between the comparison checkpoints. No synthetic external report was evidenced. |

Comparison of the pre-incident spending head with the two affected revisions found no lost, deleted, or duplicated genuine transaction. The incident changed projections and one field on a genuine log entry. The comparison found no fixture income, savings, salary, bills, subscriptions, category mappings, or deduplication keys committed to live data. The five legacy Supabase document rows matched the earlier backup and the investigation checked all 19 coordinator heads.

## Backup and repair

The earlier encrypted archives passed checksum validation and were used for the comparison. Fresh pre-repair Supabase and D1 exports and coordinator head metadata were encrypted under a separately stored owner-only key. All three passed a decrypt-and-compare round trip and SHA-256 validation. The D1 export restored to SQLite and passed its integrity check. The fresh Supabase public archive restored to a disposable RAM-backed PostgreSQL database and matched its document, replica and report inventory. The dry run and operation journal are in the private incident recovery directory. Recovery artifacts and actual amounts stay outside Git.

The approved repair compared the current generation, revision and digest of the inspected heads before writing. It restored the latest genuine bank observation from December 4 at 21:56:27, removed the two fixture receipts and their linked expense from the active document, restored the baseline and balance projection, and recomputed the lifetime summary. It replaced the six incident log entries and the repair-generated reversal with neutral audit entries using the same IDs. It kept the source and ID of the genuine duplicate-observation entry and removed its contaminated derived value. The operation IDs below identify the three accepted writes.

| Document | Accepted revision | Operation ID |
| --- | --- | --- |
| `spend/data.json` | 288 | `6f020a76-13eb-40ab-8c6f-19df6e645d15` |
| `spend/summary.json` | 103 | `fd243428-06c2-450c-a4b5-ab2bcab256a0` |
| `spend/logs.json` | 769 | `b2cb8a39-5b5f-43b2-9870-02ec8a2992ec` |

The coordinator, D1, Supabase and Blob match on the repaired heads. Prior immutable replicas and encrypted evidence preserve the incident history. The coordinator accepts a new edit only against the latest version, so an older replica cannot promote itself. If any repair operation needs reversal, use its receipt and the encrypted dry run to reconcile the change against the latest head, preserve later genuine edits, and submit a new conditional operation after approval. A whole-database rollback would risk replacing those edits.

The live Web Spending and Transactions views were verified using a fresh authenticated browser context. The authenticated production snapshot reported the same latest genuine bank observation and excluded the fixture transactions. The owner verified the production Android display after refreshing. The installed WPF and Tauri displays both showed the corrected bank observation and Transactions without the fixture entries. Their stored connection settings pointed to production and both clients refreshed after the repair.

## Isolation changes

The launcher now requires a fresh source mirror without dotenv files, an owner-only runtime, generated credentials and a Linux or WSL loopback-only network namespace. The host forwards exactly two loopback TLS sockets into the namespace. PostgreSQL and external providers cannot be reached from that bridge. The databases use separate data and authority roles and instance markers, and the launcher verifies the actual PostgreSQL directory before creating databases or seeding. The synthetic Web process checks its namespace and database marker and rejects provider settings. It disables Pusher and cannot route to external storage, email or notification services. The SMS fixture verifies the peer certificate and compares the running pilot identity before submitting. The Web branch requires the matching fixture marker on the pilot and rejects it on the normal Web route. The branch stays local. The already deployed production endpoints returned HTTP 401 for the generated pilot SMS and native credentials in read-only checks.

The isolation suite checks startup refusal with conflicting credentials, dotenv variants, and direct launch outside the sandbox. Loopback test listeners stand in for a database, coordinator, and Pusher and receive no calls from the namespace. The controlled pilot passed browser sign-in and logout, missing and mismatched marker rejection, expense deduplication, late receipts, and income ingestion. The Android, WPF and Tauri build guards rejected an isolated client configured with an unexpected Web origin. The Web production build, type checking and all 536 Web tests passed. The Security V2 vault, issuer, staging and interoperability suites passed, including the fictional restore rehearsal. See the [review handoff](security-v2-review.md#isolated-developer-environment) for the supported commands.

## Read-only recheck

On December 5 the readiness pass verified all 19 current production document heads against D1, Supabase and Vercel Blob. The check used coordinator status and D1 verification GETs, read-only Supabase transactions and immutable Blob reads. All three repair receipts remained available. The active financial records excluded both fixture receipt IDs, the associated expense ID and the known fixture markers. The genuine bank receipts from the incident comparison retained their contents. The coordinator showed zero pending jobs. All five encrypted archive manifests passed a fresh SHA-256 check. Historical immutable copies and recovery evidence were preserved.

The readiness pass also found that the original network namespace left the host filesystem visible to the same Linux user. Bubblewrap now gives the pilot a private mount view and process namespace. The source mirror and the selected synthetic state are accessible inside it. The regular checkout, host home and provider sockets are outside it. The new regression test checks a simulated host dotenv file, an attempted source symlink and another process's filesystem root. All five isolation tests passed.
