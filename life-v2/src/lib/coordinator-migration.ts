import { hash, validReplica, type Commit, type Snapshot } from "./storage-protocol";

export type LegacyHead = { pathname: string; payload: unknown; updatedAt: string };

/** A repeatable seed may advance only a previous bootstrap, never live edits. */
export async function planBootstrap(pathname: string, row: LegacyHead | undefined, current: Snapshot | null): Promise<Commit | null> {
  const payload = row?.payload ?? null;
  const deleted = !row;
  const updatedAt = row?.updatedAt ?? new Date(0).toISOString();
  const contentHash = await hash({ payload, deleted });
  if (current) {
    if (current.pathname !== pathname || !current.operationId.startsWith("bootstrap-") ||
        !await validReplica(current, current)) throw new Error(`${pathname}: existing head is not a valid bootstrap; refusing to overwrite live data`);
    if (current.hash === contentHash && current.updatedAt === updatedAt) return null;
  }
  // Stable across retries of this exact baseline and expected revision.
  const id = await hash({ pathname, contentHash, updatedAt, expected: current ?
    { generation: current.generation, revision: current.revision } : null });
  return { pathname, operationId: `bootstrap-${id}`, expected: current ?
    { generation: current.generation, revision: current.revision } : null,
    payload, deleted, updatedAt, source: "bootstrap" };
}

export async function verifyBaseline(pathname: string, row: LegacyHead | undefined, snapshot: Snapshot | null): Promise<Snapshot> {
  if (!snapshot || snapshot.pathname !== pathname || !await validReplica(snapshot, snapshot) ||
      snapshot.hash !== await hash({ payload: row?.payload ?? null, deleted: !row }) ||
      snapshot.updatedAt !== (row?.updatedAt ?? new Date(0).toISOString())) {
    throw new Error(`${pathname}: baseline differs from coordinator; keep storage frozen and rerun --seed`);
  }
  return snapshot;
}
