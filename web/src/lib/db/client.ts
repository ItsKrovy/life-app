import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { FINANCE_REPORT_SCHEMA_SQL } from "../finance-reports/schema";
import { syntheticEnvironment } from "../synthetic-environment.server";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS exchange_rates (
  base_currency text NOT NULL, quote_currency text NOT NULL,
  rate numeric NOT NULL CHECK (rate > 0), rate_type text NOT NULL,
  provider text NOT NULL, rate_date text NOT NULL, fetched_at text NOT NULL,
  PRIMARY KEY (base_currency, quote_currency, rate_type, provider, rate_date)
);
CREATE TABLE IF NOT EXISTS documents (
  pathname text PRIMARY KEY,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS document_replicas (key text PRIMARY KEY, snapshot jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS document_storage_control (
  id integer PRIMARY KEY CHECK (id = 1), mode text NOT NULL DEFAULT 'legacy'
  CHECK (mode IN ('legacy', 'frozen', 'coordinator'))
);
INSERT INTO document_storage_control (id, mode) VALUES (1, 'legacy') ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION fence_legacy_documents() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM document_storage_control WHERE id = 1 AND mode = 'legacy' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document storage migrated or frozen; legacy writes are disabled'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'documents_authority_fence'
    AND tgrelid = 'documents'::regclass) THEN
    CREATE TRIGGER documents_authority_fence BEFORE INSERT OR UPDATE OR DELETE ON documents
      FOR EACH ROW EXECUTE FUNCTION fence_legacy_documents();
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS files (
  pathname text PRIMARY KEY,
  content bytea NOT NULL,
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  size integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS desktop_release_notifications (
  channel text PRIMARY KEY,
  run_number bigint NOT NULL,
  version text NOT NULL
);
${FINANCE_REPORT_SCHEMA_SQL}
`;

export function databaseUrl(): string | undefined {
  const sandbox = syntheticEnvironment();
  if (sandbox) return sandbox.databaseUrl;
  const raw = process.env.DATABASE_URL?.trim();
  return raw || undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(databaseUrl());
}

let sql: ReturnType<typeof postgres> | null = null;
let db: ReturnType<typeof drizzle<typeof schema>> | null = null;
let schemaReady: Promise<void> | null = null;

function createClient() {
  const url = databaseUrl();
  if (!url) {
    throw new Error("DATABASE_URL not set");
  }
  // Transaction pooler (port 6543) cannot use prepared statements.
  // Session pooler (5432) is fine with either; disable prepare for both.
  return postgres(url, {
    max: 1,
    prepare: false,
    ssl: "require",
    idle_timeout: 20,
    connect_timeout: 15,
    onnotice: () => {},
  });
}

export function getSql() {
  if (!sql) sql = createClient();
  return sql!;
}

export function getDb() {
  // Drizzle replaces postgres.js JSON/date codecs. Keep its client separate
  // so raw transactions retain sql.json(), Date parameters, and Date results.
  if (!db) db = drizzle(createClient(), { schema });
  return db!;
}

export async function ensureSchema(): Promise<void> {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL not set");
  }
  if (!schemaReady) {
    schemaReady = (async () => {
      const sandbox = syntheticEnvironment();
      const sql = getSql();
      if (sandbox) {
        const [row] = await sql`select marker, current_database() as database, host(inet_server_addr()) as address
          from life_synthetic_fixture`;
        if (row?.marker !== sandbox.id || row.database !== "life_pilot_data" || row.address !== "127.0.0.1") {
          throw new Error("Synthetic database identity verification failed");
        }
      }
      await sql.unsafe(SCHEMA_SQL);
    })()
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  await schemaReady;
}
