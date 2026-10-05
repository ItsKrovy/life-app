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
`master` that change `storage-coordinator/**`. Changes elsewhere alone do not
trigger it. It installs locked dependencies with Node 24, runs typechecking,
tests, and a deployment dry run, then deploys `life-storage-coordinator` using
the checked-in Wrangler configuration. Deployments run one at a time.

To test the deployment trigger, push a small change to this README to `master`,
then check the `Deploy storage coordinator` run in the repository's Actions tab.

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
coordinator shared secret. Current-read failures can recover from the accepted
payload stored in the Durable Object, never an older fallback version.

See [architecture](../web/docs/storage-architecture.md) for the original design
and [todo.md](../todo.md) for rollout gates still requiring production evidence..
