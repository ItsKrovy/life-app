# Life storage coordinator

Priority 3 uses a Cloudflare Durable Object per document for revision ordering,
operation receipts, recovery payloads, and durable replication alarms. Normal
writes stage immutable private Vercel Blob snapshots first and fall back to an
authenticated Vercel endpoint backed by Supabase. Only accepted heads are served.
The five application documents participate; files and FX remain in Postgres.

**Setup, diagnosis, migration, cutover and rollback commands:**
[storage-setup.md](../web/docs/storage-setup.md).

The previous README incorrectly described already implemented components as a
non-deployable draft and suggested seeding before freezing legacy writers. Follow
the new runbook. Deployment and production cutover are separate from local tests.

Use Node 24 (Wrangler requires at least Node 22), then:

```bash
npm ci
npm run types
npm run typecheck
npm test
npm run build
```

`build` is a dry run; `deploy` changes the deployed Worker. Secrets belong in
Wrangler secrets, never the JSON config. Test bindings are isolated from the
production URL and namespaces; providers are mocked in the DO runtime tests.

## Automatic deployment

The `Deploy storage coordinator` GitHub Actions workflow runs on pushes to
`master` that change `storage-coordinator/**`, the shared
`web/src/lib/storage-protocol.ts`, the shared fasting validator
`web/src/modules/fasting/lib/types.ts`, or the deployment workflow. It installs locked dependencies with Node 24, runs typechecking,
tests, and a deployment dry run, then deploys `life-storage-coordinator` using
the checked-in Wrangler configuration. Deployments run one at a time.

You can also run it manually from **Actions → Deploy storage coordinator → Run
workflow**, selecting `master`, to redeploy the current backend without another
code change.

If Marathon reports `400: Choose a valid start in the past and a positive
duration.`, the coordinator still has the validator from before Marathon support.
Deploy the current coordinator, then retry synchronization on the affected device.
Both web and coordinator must accept `plannedDurationSeconds: null`; deploying
only web leaves the older Worker rejecting otherwise valid Marathon saves.

Set these repository secrets in GitHub Actions before the first deployment:

- `CLOUDFLARE_API_TOKEN`: a token authorized to deploy Workers in the target account.
- `CLOUDFLARE_ACCOUNT_ID`: the account containing `life-storage-coordinator`.

See [Cloudflare's GitHub Actions authentication guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#1-authentication)
for token setup. Runtime Worker secrets must already be configured in Cloudflare
as described in the storage setup runbook.

The checked-in production configuration uses `STORAGE_MODE=live` and
`BOOTSTRAP_PROVIDER=supabase`. A new migration must first use
`STORAGE_MODE=bootstrap`, which rejects normal app writes. The
Supabase option avoids Blob operations for bootstrap snapshots and retains
pending Blob repair jobs durably. It does not mean both providers are replicated.
After verified activation set `STORAGE_MODE=live`. Live mode always tries Blob
first and repairs initial replicas, even with `BOOTSTRAP_PROVIDER=supabase`.
That setting only defers Blob access while `STORAGE_MODE=bootstrap`.

`GET /health?check=providers` authenticates to the replica endpoint and checks
namespace/table readiness without writing a document. Failed commits report
`no_provider_accepted` with safe per-provider error codes. All routes require the
coordinator shared secret. Accepted heads include their complete durable payload.
Reads reuse that current head while its revision's verification is under 24 hours
old, without calling either replica. Commits already verify uploads and record the
new head's verification atomically; this cache survives eviction and never delays
visibility of a new revision. The next read after expiry checks replicas Blob-first,
repairs missing copies, and can recover from the accepted payload if both fail.
Concurrent checks share one request and cannot return a superseded revision.

Every non-bootstrap commit also retains a durable effects job. The Vercel effects
endpoint publishes Pusher document invalidations for all document paths, and keeps
Spend's action-log/expense effects. Failed notifications retry automatically.
Deploy the matching web backend before the coordinator so the generalized effects
handler is ready. Old clients may continue their existing refresh schedules until
rebuilt/reloaded. See [client-sync.md](../web/docs/client-sync.md).

See [architecture](../web/docs/storage-architecture.md) for the original design
and [todo.md](../todo.md) for rollout gates still requiring production evidence..

## Blob alone reports offline

The badge probes Blob from the Worker, using the Worker's `BLOB_READ_WRITE_TOKEN`.
A working Vercel deployment or a successful local Blob request does not verify
that Worker secret. Deploy both coordinator and web diagnostics to see the safe
failure code in the badge tooltip; replication failures also include the code
in `replication_pending` logs.

- `blob_access_denied`: update the Worker's token for the intended private store.
- `blob_store_not_found`: verify the token belongs to an existing store.
- `blob_store_suspended`: check the store's usage and billing status.
- `blob_rate_limited`: check request limits; durable repair jobs already retry.
- `timeout` or `blob_service_unavailable`: check Worker-to-Blob availability.

After confirming `web/.env` contains the intended private-store token, synchronize
only that secret from the repository root (requires Cloudflare authentication):

```bash
node --env-file=web/.env -e 'const token = process.env.BLOB_READ_WRITE_TOKEN; if (!token) throw Error("Missing Blob token"); process.stdout.write(token)' | (cd storage-coordinator && npx wrangler secret put BLOB_READ_WRITE_TOKEN)
```

Recheck using the storage badge. Accepted document replicas are immutable,
versioned snapshots under `production/`; legacy Blob JSON paths are not updated.
Pending repairs retry automatically without remigrating or deleting documents.

## Adding a module document

The coordinator imports its allowed document paths from
`web/src/lib/storage-protocol.ts`. Deploy the coordinator whenever that list
changes; deploying only the web app leaves the live Worker rejecting new paths
with `400 invalid_path`.

Korean grades use `korean/data.json`. No new secrets, database tables, or manual
migration are needed. The web backend initializes the absent document through a
conditional coordinator commit on its first read. Deploy both the updated web
backend and coordinator, then refresh the recorder on web and Android.
