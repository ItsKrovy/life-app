import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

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
CREATE TABLE IF NOT EXISTS files (
  pathname text PRIMARY KEY,
  content bytea NOT NULL,
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  size integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
`;

export function databaseUrl(): string | undefined {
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
  sql = postgres(url, {
    max: 1,
    prepare: false,
    ssl: "require",
    idle_timeout: 20,
    connect_timeout: 15,
    onnotice: () => {},
  });
  db = drizzle(sql, { schema });
}

export function getSql() {
  if (!sql) createClient();
  return sql!;
}

export function getDb() {
  if (!db) createClient();
  return db!;
}

export async function ensureSchema(): Promise<void> {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL not set");
  }
  if (!schemaReady) {
    schemaReady = getSql()
      .unsafe(SCHEMA_SQL)
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  await schemaReady;
}
