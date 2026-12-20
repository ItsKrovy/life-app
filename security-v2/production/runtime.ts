import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postgres from "postgres";
import type { Assets } from "../authority/http.ts";

export function httpsOrigin(value: string) {
  const origin = new URL(value);
  if (origin.protocol !== "https:" || origin.origin !== value || origin.username || origin.password) {
    throw new Error("Expected an exact HTTPS origin");
  }
  return origin;
}

export function configuration() {
  const required = (key: string) => {
    const value = process.env[key]?.trim();
    if (!value) throw new Error("Missing required issuer setting " + key);
    return value;
  };
  const authority = required("LIFE_ISSUER_AUTHORITY");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(authority)) throw new Error("Invalid authority UUID");
  const databaseUrl = required("LIFE_ISSUER_DATABASE_URL");
  const database = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(database.protocol) || !database.hostname || !database.pathname.slice(1)
    || database.search || database.hash || databaseUrl === process.env.DATABASE_URL?.trim()
    || databaseUrl === process.env.LIFE_AUTH_V2_DATABASE_URL?.trim()) {
    throw new Error("Expected a dedicated authority-owner PostgreSQL connection");
  }
  return { databaseUrl, authority, caFile: process.env.LIFE_ISSUER_DATABASE_CA_FILE };
}

export async function connect(config: ReturnType<typeof configuration>) {
  const ca = config.caFile && await readFile(config.caFile, "utf8");
  return postgres(config.databaseUrl, {
    max: 8,
    prepare: false,
    idle_timeout: 15,
    connect_timeout: 5,
    ssl: ca ? { ca, rejectUnauthorized: true } : "verify-full",
    connection: { application_name: "life-security-authority", statement_timeout: 5000 },
    onnotice() {},
  });
}

export async function portalAssets(withWorkspace = false): Promise<Assets> {
  const [html, landscape, css, bundle] = await Promise.all([
    readFile(new URL("./portal.html", import.meta.url), "utf8"),
    readFile(new URL("./landscape.svg", import.meta.url), "utf8"),
    readFile(new URL("./portal.css", import.meta.url), "utf8"),
    withWorkspace && process.env.LIFE_ISSUER_PORTAL_BUNDLE === "1"
      ? readFile(new URL("./portal.bundle.js", import.meta.url), "utf8")
      : build({ entryPoints: [fileURLToPath(new URL("./portal.ts", import.meta.url))],
      ...(withWorkspace ? {
        inject: ["shadow-review", "vault-realtime"].map(file =>
          fileURLToPath(new URL(`../../web/src/lib/${file}.ts`, import.meta.url))),
        tsconfig: fileURLToPath(new URL("../../web/tsconfig.json", import.meta.url)),
      } : {}),
      bundle: true, write: false, format: "iife", platform: "browser", target: ["chrome120", "safari17", "firefox121"] })
        .then(result => result.outputFiles[0].text),
  ]);
  return {
    "/portal": { contentType: "text/html; charset=utf-8", content: html.replace("<!-- landscape -->", () => landscape) },
    "/portal.css": { contentType: "text/css; charset=utf-8", content: css },
    "/portal.js": { contentType: "application/javascript; charset=utf-8", content: bundle },
  };
}
