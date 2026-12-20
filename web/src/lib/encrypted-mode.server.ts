import postgres, { type Sql } from "postgres";
import { checkVaultStore } from "../../../security-v2/shadow-store.ts";

// An unrecognized mode must never silently reopen the ordinary handlers.
export function encryptedOnly(env = process.env) {
  if (env.LIFE_FINANCIAL_MODE === undefined) return false;
  if (!["encrypted-v1", "import-v1"].includes(env.LIFE_FINANCIAL_MODE) || env.LIFE_AUTH_V2_POLICY !== "required")
    throw new Error("Invalid encrypted workspace configuration");
  const issuer = new URL(env.LIFE_AUTH_V2_ISSUER_ORIGIN ?? "");
  const hub = new URL(env.LIFE_AUTH_V2_WEB_ORIGIN ?? "");
  if (issuer.protocol !== "https:" || issuer.origin !== env.LIFE_AUTH_V2_ISSUER_ORIGIN ||
      hub.protocol !== "https:" || hub.origin !== env.LIFE_AUTH_V2_WEB_ORIGIN || issuer.origin === hub.origin ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(env.LIFE_AUTH_V2_AUTHORITY ?? ""))
    throw new Error("Unexpected encrypted workspace authority");
  return true;
}

let connection: Sql | undefined;
export async function vaultDatabase(synthetic?: Sql) {
  if (!encryptedOnly()) throw new Error("Encrypted workspace unavailable");
  if (!synthetic && !connection) {
    const value = process.env.LIFE_VAULT_DATABASE_URL?.trim();
    const database = new URL(value ?? "");
    if (!value || !["postgres:", "postgresql:"].includes(database.protocol) || !database.hostname ||
        database.pathname.length < 2 || database.search || database.hash ||
        [process.env.DATABASE_URL, process.env.LIFE_AUTH_V2_DATABASE_URL, process.env.LIFE_ISSUER_DATABASE_URL]
          .some(other => other?.trim() === value)) throw new Error("Dedicated vault database required");
    const ca = process.env.LIFE_VAULT_CA_PEM?.trim();
    connection = postgres(value, { prepare: false, max: 2, connect_timeout: 5, idle_timeout: 15,
      ssl: ca ? { ca, rejectUnauthorized: true } : "verify-full",
      connection: { statement_timeout: 8000 }, onnotice() {} });
  }
  const sql = synthetic ?? connection!;
  await checkVaultStore(sql, process.env.LIFE_AUTH_V2_AUTHORITY!, !!synthetic);
  return sql;
}

export async function transferState() {
  if (process.env.LIFE_FINANCIAL_MODE !== "import-v1") return "sealed";
  const sql = await vaultDatabase();
  const [row] = await sql`select exists(select 1 from life_shadow_v1) as sealed,
    expires_at > clock_timestamp() as paused from life_vault_import_v1 where singleton`;
  if (!row) throw new Error("Missing vault transition state");
  return row.sealed ? "sealed" : row.paused ? "paused" : "ordinary";
}
