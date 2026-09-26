# Life storage coordinator — implementation in progress

This folder is a draft for Priority 3. It is **not deployable yet** and is not
connected to the web app. Production continues to use its existing storage.

The chosen direction is Blob-first document storage, background Supabase
replication, and an independent Cloudflare Durable Object recording accepted
versions and recovery payloads. The initial protocol types and provider adapters
are drafted. The Worker entry point, durable transactions, replication alarms,
web integration, migration tooling, and tests still need implementation.

This is still a pre-rollout implementation. TypeScript checks and the web build
pass. The Durable Object test suite contains eight scenarios, but the local
Cloudflare test runner needs a loopback listener and could not run in the
restricted sandbox; run `npm test` from this folder on a normal development
machine before deployment.

## Account setup checkpoint (2026-09-26)

Wrangler OAuth login was confirmed by the user. Cloudflare's official agent
setup instructions were fetched from
<https://developers.cloudflare.com/agent-setup/prompt.md>.

The 14 official Cloudflare skills were installed for Codex. The five MCP servers
listed in that guide were registered in the desktop Codex configuration. Restart
Codex to load the new servers. This account setup does not deploy the Worker,
migrate financial records, or complete Priority 3.

## Remaining implementation and release gates

- Complete and validate the Worker and web integration before deployment.
- Verify dependency versions and generate a lockfile; dependencies have not yet
  been installed in this folder.
- Configure a private Blob store, authenticated Supabase replica endpoint, and
  separate service secrets without committing their values.
- Use a staging namespace with synthetic records to test retries, conflicts,
  tombstones, provider outages, and recovery across process restarts.
- Measure deployed latency and request costs, including the authority lookup.
- Backfill and verify current production records; fence all legacy writers before
  enabling the new authority. Do not use an environment toggle to switch an
  active authority without reconciliation.

See `../life-v2/docs/storage-architecture.md` and `../todo.md` for the full
acceptance criteria. Do not check off the implementation or rollout stages based
on the Cloudflare login or MCP installation alone.
