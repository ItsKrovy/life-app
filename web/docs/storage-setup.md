# Priority 3 setup and migration

Updated 2026-09-27. Run these steps in order. This runbook replaces the earlier
instruction to seed documents while allowing legacy writes to continue.

## What the reported error means

`no_provider_accepted` is emitted by the Cloudflare coordinator when it cannot
stage and read back the new immutable snapshot. With `BOOTSTRAP_PROVIDER=supabase`,
Blob is deliberately skipped during bootstrap, so this error means the Supabase
**replica path** failed:

```
migration -> Cloudflare Worker -> https://glpzghoo.vercel.app/api/storage -> Supabase document_replicas
```

The existing five rows in `documents` and `document_storage_control.mode=legacy`
are the migration source. They do not configure this HTTP path. `legacy` is an
application authority state, unrelated to Supabase legacy API keys. The Worker
uses `REPLICA_SECRET` to authenticate to the web app; the web app uses its own
`DATABASE_URL` to reach Postgres. A Supabase anon/service-role API key is not used.

Read-only inspection found five legacy documents, zero replicas, and five
uninitialized coordinator heads. The deployed Worker points to the URL above,
uses the `production` namespace, and has all three required secret names.
The local replica secret authenticated successfully to the web endpoint. The
running code hides the downstream exception, so the exact failing credential,
namespace, or database operation has NOT been proven. Deploy the diagnostics
below before retrying. Do not infer successful replication from `/health` alone.

## Environment ownership

| Setting                 | Local `web/.env`                                          | Vercel Production              | Cloudflare Worker                                        |
| ----------------------- | ------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| `DATABASE_URL`          | Existing production Postgres URI                              | Same database                  | Not needed                                               |
| `DOCUMENT_STORAGE`      | `legacy` for migration                                        | `legacy` until cutover         | Not used                                                 |
| `COORDINATOR_URL`       | `https://life-storage-coordinator.my-as-glpzghoo.workers.dev` | Same URL                       | Not needed                                               |
| `COORDINATOR_SECRET`    | Existing random secret, at least 32 characters                | Same secret                    | Same secret                                              |
| `REPLICA_SECRET`        | Existing separate random secret, at least 32 characters       | Same secret                    | Same secret                                              |
| `REPLICA_NAMESPACE`     | `production`                                                  | `production`                   | `production`                                             |
| `STORAGE_NAMESPACE`     | Not used                                                      | Not used                       | `production`                                             |
| `REPLICA_URL`           | Not used                                                      | Not used                       | `https://glpzghoo.vercel.app/api/storage`                |
| `BLOB_READ_WRITE_TOKEN` | Source for Worker setup                                       | Not needed by document adapter | Token for a **private** Blob store                       |
| `BOOTSTRAP_PROVIDER`    | Not used                                                      | Not used                       | `supabase` while Blob quota is constrained; later `blob` |
| `STORAGE_MODE`          | Not used                                                      | Not used                       | `bootstrap` until activation; then `live`                |

Local `.env` and `.dev.vars` values do not upload themselves to either host.
The checked-in Worker config contains non-secret variables. Never change the
namespace on an active Worker as an isolation mechanism: its Durable Object
identities are document paths. Use a separate Worker/DO namespace, database, and
Blob store for staging.

## 1. Use the supported runtime and prepare the database

Commands below are Bash/WSL commands for this checkout. Node 24 is installed here;
the default system Node 20 is too old for the pinned Wrangler.

```bash
export PATH=/home/adiya/.nvm/versions/node/v24.18.0/bin:$PATH
set -euo pipefail
cd /home/adiya/projects/life-app/web
node --version
npm ci
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --prepare
```

`--prepare` installs the schema, authority control row, and legacy-write fence.
It leaves existing document content and the current authority mode unchanged.
Do not substitute `drizzle-kit push`: the SQL trigger is part of this setup.
Keep the existing credentials in `.env`. Do not run the old Blob migration or its
`--delete-blob` option.

## 2. Configure and deploy the web endpoint first

Link to the **existing Vercel project serving glpzghoo.vercel.app** when prompted.
Do not create another project. Run the deployment from the same root used by that
project (the commands below assume its linked root is `web`).

```bash
npx vercel link
npx vercel env ls production

# Validate before piping any values into the deployment CLIs.
node --env-file=.env --input-type=module <<'JS'
for (const key of ['DATABASE_URL', 'COORDINATOR_URL', 'COORDINATOR_SECRET', 'REPLICA_SECRET', 'BLOB_READ_WRITE_TOKEN']) {
  if (!process.env[key]) throw new Error(`${key} is missing`);
}
for (const key of ['COORDINATOR_SECRET', 'REPLICA_SECRET']) {
  if (process.env[key].length < 32) throw new Error(`${key} must have at least 32 characters`);
}
JS

# Values travel over stdin; do not paste secrets into shell history.
env_value() {
  node --env-file=.env -e 'const v=process.env[process.argv[1]]; if(!v) throw Error("Missing environment value"); process.stdout.write(v)' "$1"
}
for key in DATABASE_URL COORDINATOR_URL COORDINATOR_SECRET REPLICA_SECRET; do
  env_value "$key" | npx vercel env add "$key" production --force
done
printf %s production | npx vercel env add REPLICA_NAMESPACE production --force
printf %s legacy | npx vercel env add DOCUMENT_STORAGE production --force
npx vercel --prod
```

Stop if any command fails. Wait for the successful deployment before proceeding.
Existing login, mobile, SMS, cron, and Pusher variables stay configured on Vercel.
Deploy the edited source, not an old deployment with only new environment values.

## 3. Configure and deploy the Worker

Still in `web`, with the `env_value` helper above defined:

```bash
for key in COORDINATOR_SECRET REPLICA_SECRET BLOB_READ_WRITE_TOKEN; do
  env_value "$key" | (cd ../storage-coordinator && npx wrangler secret put "$key")
done
cd ../storage-coordinator
npm ci
npx wrangler whoami
npx wrangler secret list
npm run deploy
cd ../web
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --check
```

Use the existing Cloudflare account/Worker. `wrangler.jsonc` currently sets
`STORAGE_MODE=bootstrap`, `BOOTSTRAP_PROVIDER=supabase`, and both namespaces to
`production`. Secret updates deploy Worker versions; the final `npm run deploy`
also installs the new diagnostics/code and the checked-in non-secret settings.

`--check` is read-only. It checks the Worker -> web -> database path using
an authenticated GET and prints safe metadata for all five heads. Require
`databaseMode=legacy`, `workerMode=bootstrap`, `webMode=legacy`, namespace
`production`, and five `uninitialized` heads for this first cutover. A previous
partial bootstrap can also be resumed after examining its metadata.

| Diagnostic                                              | Fix                                                                                |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `replica_not_configured`                                | Set Worker `REPLICA_SECRET` and `REPLICA_URL`, then deploy.                        |
| `replica_http_401:unauthorized`                         | Synchronize `REPLICA_SECRET` on Worker and Vercel Production; redeploy Vercel.     |
| `replica_http_503:not_configured`                       | Vercel's deployed `REPLICA_SECRET` is absent or shorter than 32 characters.        |
| `replica_http_400:namespace_mismatch`                   | Set Vercel Production `REPLICA_NAMESPACE=production`, then redeploy.               |
| `replica_http_404` / `405` / `replica_invalid_response` | Wrong URL, old app deployment, or missing new GET route.                           |
| `replica_http_301` / `307` / `308`                      | Use the final canonical HTTPS URL; the adapter refuses redirects.                  |
| `replica_http_503:replica_unavailable`                  | Check Vercel `DATABASE_URL`, connectivity, table permissions, and run `--prepare`. |
| `replica_http_409:replica_conflict`                     | Deploy the web JSONB encoding fix, then retry sync. Matching legacy string replicas repair on retry; genuinely different replicas still conflict. |
| `timeout` / `provider_unavailable`                      | Inspect network/firewall/deployment protection and Vercel function logs.           |
| `blob_not_configured`                                   | Worker lacks a private-store Blob token; optional only for Supabase bootstrap.     |
| `no_provider_accepted` with no provider details         | The Worker is still running the old code. Deploy this version.                     |

The health probe checks authentication, namespace, and table reads. Actual seed
writes additionally prove INSERT permission and read-back integrity. Provider
errors appear in the migration command and structured Worker logs without
financial payloads or secret values.

The replica endpoint stores snapshots as JSONB objects using `sql.json(snapshot)`.
Older endpoint versions double-encoded snapshots as JSON strings, causing a 409
even immediately after a successful insert. The fixed endpoint reads matching
legacy strings and normalizes them on a write retry only after verifying the
revision, operation ID, timestamp, deletion flag, and payload hash. No bulk data
reset or coordinator redeployment is needed for this fix. Deploy the web app,
then retry pending edits from the device that saved them.

## 4. Freeze, backfill, and verify

First synchronize any dirty browser edits. Close other editing sessions and pause
the external SMS/cron callers during the cutover so they can retry afterward.
From `--freeze` until the final app deployment, legacy document access is blocked;
this is an intentional maintenance window. Files/FX remain Postgres-backed.

```bash
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --freeze
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --seed
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --verify
```

`--freeze` waits for legacy transactions, persists the fence, and writes a private
local backup to `.storage-backups/`. Keep that backup outside Git. `--seed` reads
the frozen database directly and copies all five heads, including tombstones for
missing documents. It checks hashes, timestamps, and actual Supabase replica
contents, rather than accepting a coordinator recovery read as proof of mirroring.
An interrupted run remains frozen. Rerun `--seed`; it skips matching baselines and
advances only older bootstrap heads with revision checks. It refuses live edits.

With `BOOTSTRAP_PROVIDER=supabase`, pending Blob jobs are expected. This is a
Supabase-backed bootstrap with a durable Cloudflare recovery copy, **not completed
dual-provider replication**. Default activation refuses that incomplete state.

## 5. Activate (choose one route)

For full dual-provider cutover, set `BOOTSTRAP_PROVIDER` to `blob` in
`storage-coordinator/wrangler.jsonc`, deploy the Worker, and wait for queued Blob
jobs to catch up. Deferred bootstrap jobs can take up to one hour to become due.
Run `--verify` again, then:

```bash
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --activate
```

If Blob quota is still exhausted and you explicitly accept temporarily relying
on Supabase plus the coordinator recovery copy:

```bash
DOCUMENT_STORAGE=legacy npm run migrate:coordinator -- --activate --allow-pending-blob
```

After successful activation, change **only** `STORAGE_MODE` to `live` in
`storage-coordinator/wrangler.jsonc`, then:

```bash
cd /home/adiya/projects/life-app/storage-coordinator
npm run deploy
cd ../web
printf %s coordinator | npx vercel env add DOCUMENT_STORAGE production --force
npx vercel --prod
npm run migrate:coordinator -- --check
```

Require `databaseMode=coordinator`, `workerMode=live`, and `webMode=coordinator`.
Refresh the browser to obtain coordinator revisions. Test a small intentional
edit, refresh, and check that the pending queue drains. Resume the paused callers.
Keep local `DOCUMENT_STORAGE=legacy` for migration diagnostics unless you are
running the web app locally; local web development must use `coordinator` now.

Ordinary writes remain Blob-first even if `BOOTSTRAP_PROVIDER=supabase` remains
set; that flag only defers the initial bootstrap. When quota returns, set it to
`blob`, deploy, and use `--check` until every head says `replicated` and `pending`
is empty. No new migration or legacy-table rewrite is needed.

## Recovery and rollback

If bootstrap fails, fix the reported setup error and rerun `--seed` while frozen.
Do not delete partially initialized Durable Objects or old Blob objects.
Before activation, you can abandon the maintenance window only while the Worker
is still `bootstrap` and the web app is still `legacy`. In the Supabase SQL editor:

```sql
UPDATE document_storage_control SET mode = 'legacy'
WHERE id = 1 AND mode = 'frozen';
```

The next attempt must freeze and seed again, because legacy edits may have changed
the baseline. Bootstrap heads are not live authority and can be reconciled then.
After activation, **do not** flip the database back to `legacy`: its old rows are
stale. Keep the authority fenced and fix forward. A reverse migration needs a
separate maintenance procedure that exports and verifies current coordinator
heads before enabling legacy writes. A Worker code rollback does not roll back
Durable Object data.

## Validation and remaining rollout gates

Local checks: web TypeScript (including the migration CLI), full web tests,
production build, Worker types, Worker runtime tests, and Worker dry-run build.
Tests cover conditional writes, retry receipts after eviction, stale provider
fallback, tombstones, durable alarms, provider read-back, safe diagnostics,
bootstrap write gating, partial-run resume, and exact legacy log preservation.

Production cutover was not executed during this repair. Deployed latency/cost,
actual Blob private-store access and quota recovery, alarm delivery under live
outages, and end-to-end SMS/cron/browser behavior remain rollout checks. Alarm
lag above five minutes emits structured warnings; no external paging integration
is configured. Immutable history/receipts currently have no garbage collector;
monitor growth. Uploaded files and FX remain outside document failover.

Official references: [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/),
[Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/),
[Vercel environment CLI](https://vercel.com/docs/cli/env),
[Vercel deployment CLI](https://vercel.com/docs/cli/deploy),
[Blob SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk).
