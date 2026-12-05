import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { ready, server } from "@serenity-kit/opaque";
import { build } from "esbuild";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { GoogleOwnerProof } from "../owner.ts";
import { startRegistration } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey } from "../vault.ts";
import { installAccount, AuthAuthority } from "../authority/auth.ts";
import { stagingHandler } from "../authority/http.ts";
import { stagingIdentity } from "./profile.ts";
import { rejectInheritedCredentials } from "../development/isolation.ts";

rejectInheritedCredentials(process.env);
const directory = fileURLToPath(new URL(".", import.meta.url));
const mode = process.argv[2] ?? "development";
if ((mode !== "development" && mode !== "phone") || process.argv.length > 3) {
  throw new Error("Choose development or phone");
}
const port = mode === "phone" ? 8787 : 8788;
const pgPort = mode === "phone" ? 58787 : 58788;
const runtime = join(directory, "..", ".staging", mode);
await mkdir(runtime, { recursive: true, mode: 0o700 });
await chmod(runtime, 0o700);

async function optional(filename: string) {
  try {
    return await readFile(filename, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

type State = { databasePassword: string; serverSetup: string; stateKey: string };
const statePath = join(runtime, "server-state.json");
const bootstrapPath = join(runtime, "bootstrap.txt");
await ready;
let state: State;
const saved = await optional(statePath);
if (saved) {
  if (((await lstat(statePath)).mode & 0o077) !== 0) throw new Error("Staging state must be owner-only");
  state = JSON.parse(saved);
} else {
  state = { databasePassword: randomBytes(32).toString("hex"), serverSetup: server.createSetup(), stateKey: randomBytes(32).toString("hex") };
  await writeFile(statePath, JSON.stringify(state), { mode: 0o600, flag: "wx" });
}
const audience = mode === "phone" ? (await optional(join(runtime, "google-client-id.txt")))?.trim() : undefined;
if (audience && !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/u.test(audience)) {
  throw new Error("Expected a Google Web client ID in google-client-id.txt");
}
const dataDir = join(runtime, "postgres");
const google = audience ? { audience, proof: new GoogleOwnerProof(audience) } : undefined;
const pg = new EmbeddedPostgres({
  databaseDir: dataDir, port: pgPort, password: state.databasePassword, persistent: true,
  onLog() {}, onError() {},
});
let pgRunning = false;
const sql = postgres({
  host: "127.0.0.1", port: pgPort, user: "postgres", database: "postgres", password: state.databasePassword,
  connection: { application_name: "life-security-staging" }, onnotice() {},
});
const auth = new AuthAuthority(sql, state.serverSetup, Buffer.from(state.stateKey, "hex"), google);
const [html, css, bundle] = await Promise.all([
  readFile(join(directory, "index.html"), "utf8"),
  readFile(join(directory, "style.css"), "utf8"),
  build({ entryPoints: [join(directory, "browser.ts")], bundle: true, write: false, format: "iife", target: "chrome136" }),
]);
const http = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, stagingHandler(auth, port, {
  "/": { content: html, contentType: "text/html; charset=utf-8" },
  "/style.css": { content: css, contentType: "text/css; charset=utf-8" },
  "/app.js": { content: bundle.outputFiles[0].text, contentType: "application/javascript; charset=utf-8" },
}));

try {
  if (!await optional(join(dataDir, "PG_VERSION"))) await pg.initialise();
  await pg.start();
  pgRunning = true;
  const schema = await readFile(join(directory, "schema.sql"), "utf8");
  await sql.begin(tx => tx.unsafe(schema));
  const [existing] = await sql`select opaque_record is not null as registered from life_auth.account where singleton`;
  if (!existing) {
    const bootstrap = (await optional(bootstrapPath))?.trim() ?? randomBytes(32).toString("base64url");
    if (!await optional(bootstrapPath)) await writeFile(bootstrapPath, bootstrap + "\n", { mode: 0o600, flag: "wx" });
    await installAccount(sql, bootstrap);
  }
  if (mode === "development" && !(await auth.status()).registered) {
    const path = join(runtime, "fictional-login.json");
    const existing = await optional(path);
    const credentials = existing ? JSON.parse(existing) : { password: randomBytes(24).toString("base64url"), secretKey: generateSecretKey() };
    if (!existing) await writeFile(path, JSON.stringify(credentials, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    const bootstrap = (await readFile(bootstrapPath, "utf8")).trim();
    const { authentication, unlock } = await deriveAccountKeys(credentials.password, credentials.secretKey,
      decodeBase64Url((await auth.status()).salt));
    const exchange = await startRegistration(authentication, stagingIdentity);
    const pending = await auth.registerStart(bootstrap, exchange.registrationRequest);
    await auth.registerFinish(pending.challenge, exchange.finish(pending.response));
    authentication.fill(0);
    unlock.fill(0);
  }
  const live = await auth.status();
  if (live.registered) await unlink(bootstrapPath).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, "127.0.0.1", resolve);
  });
  console.log(`Security V2 ${mode} is available at http://localhost:${port}/`);
  console.log(`Local credential files are under ${runtime}`);
  if (mode === "phone" && !google) console.log("Google verification is pending a staging Web client ID.");
  await new Promise<void>(resolve => {
    process.once("SIGTERM", resolve);
    process.once("SIGINT", resolve);
  });
} finally {
  http.close();
  await sql.end({ timeout: 5 });
  if (pgRunning) await pg.stop();
}
