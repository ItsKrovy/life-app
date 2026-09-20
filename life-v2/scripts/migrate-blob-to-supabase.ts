/**
 * Copy Vercel Blob JSON + files into Supabase Postgres, then delete Blob.
 *
 *   npx tsx --env-file=.env scripts/migrate-blob-to-supabase.ts
 *   npx tsx --env-file=.env scripts/migrate-blob-to-supabase.ts --delete-blob
 */
import { del, get, list } from "@vercel/blob";
import {
  isDocumentPath,
  putStoredFile,
  saveDocument,
} from "../src/lib/db/storage";
import { ensureSchema, isDatabaseConfigured } from "../src/lib/db/client";

const deleteBlob = process.argv.includes("--delete-blob");

async function listAll() {
  const blobs: Array<{
    pathname: string;
    url: string;
    contentType?: string;
  }> = [];
  let cursor: string | undefined;
  do {
    const page = await list({ cursor, limit: 100 });
    for (const blob of page.blobs) {
      blobs.push({
        pathname: blob.pathname,
        url: blob.url,
        contentType: blob.contentType,
      });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}

async function readBlob(pathname: string): Promise<{
  bytes: Buffer;
  contentType: string;
} | null> {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  const buf = Buffer.from(await new Response(result.stream).arrayBuffer());
  return {
    bytes: buf,
    contentType: result.blob.contentType || "application/octet-stream",
  };
}

async function main() {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL not set");
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("BLOB_READ_WRITE_TOKEN not set — nothing to copy");
  }

  await ensureSchema();
  const blobs = await listAll();
  console.log(`Found ${blobs.length} blob object(s)`);

  let documents = 0;
  let files = 0;
  const copied: string[] = [];

  for (const blob of blobs) {
    let body: Awaited<ReturnType<typeof readBlob>>;
    try {
      body = await readBlob(blob.pathname);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`skip ${blob.pathname}: ${message}`);
      continue;
    }
    if (!body) {
      console.warn(`skip missing ${blob.pathname}`);
      continue;
    }

    if (isDocumentPath(blob.pathname)) {
      const text = body.bytes.toString("utf8");
      const payload = JSON.parse(text) as unknown;
      const updatedAt =
        payload &&
        typeof payload === "object" &&
        typeof (payload as { updatedAt?: unknown }).updatedAt === "string"
          ? new Date((payload as { updatedAt: string }).updatedAt)
          : new Date();
      await saveDocument(blob.pathname, payload, updatedAt);
      documents += 1;
      console.log(`document ${blob.pathname}`);
    } else {
      await putStoredFile({
        pathname: blob.pathname,
        content: body.bytes,
        contentType: body.contentType,
      });
      files += 1;
      console.log(`file ${blob.pathname} (${body.bytes.byteLength} bytes)`);
    }
    copied.push(blob.url);
  }

  console.log(`Copied ${documents} document(s) and ${files} file(s)`);

  if (deleteBlob && copied.length > 0) {
    await del(copied);
    console.log(`Deleted ${copied.length} blob object(s)`);
  } else if (copied.length > 0) {
    console.log("Re-run with --delete-blob after you confirm the app loads.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
