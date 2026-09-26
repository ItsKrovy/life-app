# Life storage coordinator

Priority 3 uses a Cloudflare Durable Object per document for revision ordering,
operation receipts, recovery payloads, and durable replication alarms. Normal
writes stage immutable private Vercel Blob snapshots first and fall back to an
authenticated Vercel endpoint backed by Supabase. Only accepted heads are served.
The five application documents participate; files and FX remain in Postgres.

**Setup, diagnosis, migration, cutover and rollback commands:**
[storage-setup.md](../life-v2/docs/storage-setup.md).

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

The checked-in rollout defaults are `STORAGE_MODE=bootstrap` and
`BOOTSTRAP_PROVIDER=supabase`. Bootstrap mode rejects normal app writes. The
Supabase option avoids Blob operations for bootstrap snapshots and retains
pending Blob repair jobs durably. It does not mean both providers are replicated.
After verified activation set `STORAGE_MODE=live`. Set `BOOTSTRAP_PROVIDER=blob`
when quota permits the remaining initial replicas to be copied.

`GET /health?check=providers` authenticates to the replica endpoint and checks
namespace/table readiness without writing a document. Failed commits report
`no_provider_accepted` with safe per-provider error codes. All routes require the
coordinator shared secret. Current-read failures can recover from the accepted
payload stored in the Durable Object, never an older fallback version.

See [architecture](../life-v2/docs/storage-architecture.md) for the original design
and [todo.md](../todo.md) for rollout gates still requiring production evidence.
