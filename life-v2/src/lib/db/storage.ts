import { eq, like, sql } from "drizzle-orm";
import { files, documents } from "./schema";
import { ensureSchema, getDb, isDatabaseConfigured } from "./client";

export { isDatabaseConfigured };

export function isDocumentPath(pathname: string): boolean {
  return (
    pathname === "state/planner.json" ||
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
    const message = e instanceof Error ? e.message : "Database connection failed";
    return { ok: false, error: message };
  }
}

export async function loadDocument(
  pathname: string,
): Promise<{ payload: unknown; updatedAt: Date } | null> {
  await ensureSchema();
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
): Promise<Date> {
  await ensureSchema();
  await getDb()
    .insert(documents)
    .values({ pathname, payload, updatedAt })
    .onConflictDoUpdate({
      target: documents.pathname,
      set: { payload, updatedAt },
    });
  return updatedAt;
}

export type StoredDocument = { payload: unknown; updatedAt: Date };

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
): Promise<T> {
  await ensureSchema();
  return getDb().transaction(async (tx) => {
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
