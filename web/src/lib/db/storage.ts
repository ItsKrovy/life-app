import { protectBankSwitch } from "@/modules/spend/lib/bank-switch";
import { publishDocumentChanged } from "../document-events";
import { eq, like, sql } from "drizzle-orm";
import { files, documents, documentStorageControl } from "./schema";
import { ensureSchema, getDb, isDatabaseConfigured } from "./client";
import { coordinatorEnabled, readCoordinatedHead, readCoordinated, commitCoordinated, RevisionConflict, type SaveContext } from "../coordinator-client";
import { hash, isBankSwitchBackup, type Version } from "../storage-protocol";
import { SPEND_STEAM_WISHLIST_PATH } from "@/modules/spend/lib/paths";
import { SALARY_LOGS_PATH } from "@/modules/spend/lib/salary-logs";

export { isDatabaseConfigured };

export function isDocumentPath(pathname: string): boolean {
  return (
    pathname === "state/planner.json" ||
    pathname === SALARY_LOGS_PATH ||
    pathname === SPEND_STEAM_WISHLIST_PATH ||
    pathname.startsWith("state/") ||
    pathname.endsWith("/data.json") ||
    pathname.endsWith("/summary.json") ||
    pathname.endsWith("/logs.json")
  );
}

function asBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value, "binary");
  throw new Error("Unexpected bytea value");
}

export async function pingDatabase(): Promise<
  { ok: true; fileCount: number } | { ok: false; error: string }
> {
  if (!isDatabaseConfigured()) {
    return { ok: false, error: "DATABASE_URL not set" };
  }
  try {
    await ensureSchema();
    const db = getDb();
    const [docRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(documents);
    const [fileRow] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(files);
    return {
      ok: true,
      fileCount: Number(docRow?.n ?? 0) + Number(fileRow?.n ?? 0),
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Мэдээллийн сангийн холболт бүтэлгүйтэв";
    return { ok: false, error: message };
  }
}

export async function loadDocument(
  pathname: string,
): Promise<StoredDocument | null> {
  const row = await loadDocumentState(pathname);
  return row?.deleted ? null : row;
}

/** Includes tombstone versions so browser CAS cannot recreate a deleted document blindly. */
export async function loadDocumentState(pathname: string): Promise<StoredDocument | null> {
  if (coordinatorEnabled()) {
    const row = await readCoordinated(pathname);
    return { payload: row.payload, updatedAt: new Date(row.updatedAt),
      version: { generation: row.generation, revision: row.revision }, deleted: row.deleted };
  }
  await ensureSchema();
  const [control] = await getDb().select().from(documentStorageControl).where(eq(documentStorageControl.id, 1));
  if (control?.mode !== "legacy") throw new Error("Document authority changed; this server must use the coordinator");
  const [row] = await getDb()
    .select()
    .from(documents)
    .where(eq(documents.pathname, pathname))
    .limit(1);
  if (!row) return null;
  return { payload: row.payload, updatedAt: row.updatedAt };
}

export async function saveDocument(
  pathname: string,
  payload: unknown,
  updatedAt = new Date(),
  context?: SaveContext,
): Promise<Date> {
  if (isBankSwitchBackup(pathname)) throw new Error("Bank switch backups are immutable");
  if (coordinatorEnabled()) {
    if (!context) throw new Error("Conditional save required. Reload this client before saving.");
    const accepted = await commitCoordinated({ pathname, payload, deleted: false,
      ...context, source: "ui" });
    return new Date(accepted.updatedAt);
  }
  await ensureSchema();
  await getDb().transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${pathname}), 0)`);
    if (pathname === "spend/data.json") {
      const [before] = await tx.select().from(documents).where(eq(documents.pathname, pathname)).limit(1);
      payload = protectBankSwitch(payload, before?.payload);
    }
    await tx
    .insert(documents)
    .values({ pathname, payload, updatedAt })
    .onConflictDoUpdate({
      target: documents.pathname,
      set: { payload, updatedAt },
    });
  });
  await publishDocumentChanged(pathname, crypto.randomUUID());
  return updatedAt;
}

export type StoredDocument = { payload: unknown; updatedAt: Date; version?: Version; deleted?: boolean };

export type DocumentUpdate<T> = {
  /** Null leaves the row unchanged. */
  save: { payload: unknown; updatedAt?: Date } | null;
  value: T;
};

/**
 * Read-modify-write one document under a transaction advisory lock.
 * Concurrent SMS deliveries and log appends otherwise each load the old
 * row and the last save drops the other one's expense or log line.
 * The callback must not touch the database — this connection is held.
 */
export async function modifyDocument<T>(
  pathname: string,
  modify: (current: StoredDocument | null) => DocumentUpdate<T> | Promise<DocumentUpdate<T>>,
  source: "sms" | "system" | "ui" = "system",
  operationId?: string,
): Promise<T> {
  if (coordinatorEnabled()) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = isBankSwitchBackup(pathname) ? await readCoordinatedHead(pathname) : await readCoordinated(pathname);
      const outcome = await modify(!row || row.deleted ? null : { payload: row.payload,
        updatedAt: new Date(row.updatedAt), version: { generation: row.generation, revision: row.revision } });
      if (!outcome.save) return outcome.value;
      const updatedAt = outcome.save.updatedAt ?? new Date();
      try {
        await commitCoordinated({ pathname, payload: outcome.save.payload, deleted: false,
          expected: row ? { generation: row.generation, revision: row.revision } : null,
          operationId: operationId ?? crypto.randomUUID(), updatedAt: updatedAt.toISOString(), source });
        return outcome.value;
      } catch (error) { if (!(error instanceof RevisionConflict)) throw error; }
    }
    throw new RevisionConflict();
  }
  await ensureSchema();
  let changed = false;
  const result = await getDb().transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${pathname}), 0)`,
    );
    const [row] = await tx
      .select()
      .from(documents)
      .where(eq(documents.pathname, pathname))
      .limit(1);
    const current = row
      ? { payload: row.payload, updatedAt: row.updatedAt }
      : null;
    const outcome = await modify(current);
    if (outcome.save) {
      if (isBankSwitchBackup(pathname) && (row || source !== "system" ||
          pathname !== `spend/bank-switch/${await hash(outcome.save.payload)}/data.json`))
        throw new Error("Invalid bank switch backup");
      changed = true;
      const updatedAt = outcome.save.updatedAt ?? new Date();
      await tx
        .insert(documents)
        .values({ pathname, payload: outcome.save.payload, updatedAt })
        .onConflictDoUpdate({
          target: documents.pathname,
          set: { payload: outcome.save.payload, updatedAt },
        });
    }
    return outcome.value;
  });
  if (changed && !isBankSwitchBackup(pathname)) await publishDocumentChanged(pathname, operationId ?? crypto.randomUUID());
  return result;
}

/** Legacy storage can commit a journal entry and its destination in one database transaction. */
export async function modifyLegacyDocumentPair(
  paths: readonly [string, string],
  operationIds: readonly [string, string],
  modify: (rows: readonly [StoredDocument | null, StoredDocument | null]) =>
    readonly [DocumentUpdate<null>["save"], DocumentUpdate<null>["save"]],
): Promise<void> {
  if (paths.some(isBankSwitchBackup)) throw new Error("Bank switch backups are immutable");
  if (coordinatorEnabled()) throw new Error("Use coordinator revisions for this write");
  await ensureSchema();
  const changed = await getDb().transaction(async tx => {
    for (const pathname of [...paths].sort())
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${pathname}), 0)`);
    const [control] = await tx.select().from(documentStorageControl).where(eq(documentStorageControl.id, 1));
    if (control?.mode !== "legacy") throw new Error("Document authority changed");
    const rows = await Promise.all(paths.map(async pathname => {
      const [row] = await tx.select().from(documents).where(eq(documents.pathname, pathname)).limit(1);
      return row ?? null;
    }));
    const changes = modify([rows[0], rows[1]]);
    const saved: string[] = [];
    for (const [index, change] of changes.entries()) {
      if (!change) continue;
      const pathname = paths[index];
      const { payload, updatedAt = new Date() } = change;
      await tx.insert(documents).values({ pathname, payload, updatedAt })
        .onConflictDoUpdate({ target: documents.pathname, set: { payload, updatedAt } });
      saved.push(pathname);
    }
    return saved;
  });
  await Promise.all(changed.map(path =>
    publishDocumentChanged(path, operationIds[path === paths[0] ? 0 : 1])));
}

export async function listStoredFiles(prefix?: string): Promise<
  Array<{
    pathname: string;
    size: number;
    uploadedAt: Date;
    contentType: string;
  }>
> {
  await ensureSchema();
  const db = getDb();
  const rows = prefix
    ? await db
        .select({
          pathname: files.pathname,
          size: files.size,
          uploadedAt: files.uploadedAt,
          contentType: files.contentType,
        })
        .from(files)
        .where(like(files.pathname, `${prefix}%`))
        .limit(100)
    : await db
        .select({
          pathname: files.pathname,
          size: files.size,
          uploadedAt: files.uploadedAt,
          contentType: files.contentType,
        })
        .from(files)
        .limit(100);
  return rows.filter((row) => !isDocumentPath(row.pathname));
}

export async function putStoredFile(input: {
  pathname: string;
  content: Buffer | Uint8Array;
  contentType?: string;
}): Promise<{ pathname: string; size: number; uploadedAt: Date }> {
  await ensureSchema();
  const content = Buffer.from(input.content);
  const uploadedAt = new Date();
  const contentType = input.contentType || "application/octet-stream";
  await getDb()
    .insert(files)
    .values({
      pathname: input.pathname,
      content,
      contentType,
      size: content.byteLength,
      uploadedAt,
    })
    .onConflictDoUpdate({
      target: files.pathname,
      set: {
        content,
        contentType,
        size: content.byteLength,
        uploadedAt,
      },
    });
  return { pathname: input.pathname, size: content.byteLength, uploadedAt };
}

export async function getStoredFile(pathname: string): Promise<{
  content: Buffer;
  contentType: string;
  pathname: string;
  size: number;
} | null> {
  await ensureSchema();
  const [row] = await getDb()
    .select()
    .from(files)
    .where(eq(files.pathname, pathname))
    .limit(1);
  if (!row) return null;
  return {
    pathname: row.pathname,
    content: asBuffer(row.content),
    contentType: row.contentType,
    size: row.size,
  };
}

export async function deleteStoredFile(pathname: string): Promise<boolean> {
  await ensureSchema();
  const removed = await getDb()
    .delete(files)
    .where(eq(files.pathname, pathname))
    .returning({ pathname: files.pathname });
  return removed.length > 0;
}

export function fileDownloadPath(pathname: string, inline = false): string {
  const params = new URLSearchParams({ pathname });
  if (inline) params.set("inline", "1");
  return `/api/blob/download?${params.toString()}`;
}

export function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}
