import { checkVaultStore, shadowSchema, vaultSchema } from "../shadow-store.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { chmod, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createServer, connect as connectSocket, type Server } from "node:net";
import { fileURLToPath } from "node:url";
import { ready, server } from "@serenity-kit/opaque";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { seedSyntheticDocuments } from "./fixtures.ts";
import { assertSyntheticSandbox, namespaceId, syntheticProfile, validateSyntheticWeb } from "./isolation.ts";
import { readTestPusherApp, realtimeProfile, realtimeProxy } from "./realtime-acceptance.ts";
import { installAccount } from "../authority/auth.ts";
import { productionIdentity } from "../authority/profile.ts";
import { startRegistration } from "../pake-client.ts";
import { decodeBase64Url, encodeBase64Url, deriveAccountKeys, generateSecretKey, newVaultKey } from "../vault.ts";

const lab = fileURLToPath(new URL("..", import.meta.url));
const web = join(lab, "..", "web");
const pilotName = process.argv[2] ?? "";
assertSyntheticSandbox(process.env);
const directory = process.env.LIFE_SYNTHETIC_RUNTIME ?? "";
const mirror = process.env.LIFE_SYNTHETIC_MIRROR ?? "";
if (!directory || !mirror || !/^[a-z0-9-]{1,30}$/u.test(pilotName) || basename(directory) !== pilotName) {
  throw new Error("The synthetic server must be launched by the sandbox");
}

const bundle = join(directory, "test-login.json");
const cert = join(directory, "localhost.pem");
const key = join(directory, "localhost-key.pem");
const issuerState = join(directory, "issuer-state.json");
const pgPath = join(directory, "postgres");
const appOrigin = "https://localhost:8791";
const issuerOrigin = "https://localhost:8790";
const audience = "100000000000-fictionalpilot.apps.googleusercontent.com";
const token = () => randomBytes(32).toString("base64url");

async function exists(path: string) {
  try { return (await lstat(path)).isFile(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

type Pilot = { nonce: string; authority: string; databasePassword: string; verifierPassword: string;
  legacyWeb: string; legacySms: string; legacyMobile: string; password: string; secretKey: string; vaultKey: string };
const state: Pilot = await exists(bundle) ? JSON.parse(await readFile(bundle, "utf8")) : {
  nonce: randomBytes(32).toString("hex"), authority: randomUUID(), databasePassword: token(), verifierPassword: token(), legacyWeb: token(),
  legacySms: token(), legacyMobile: token(), password: token(), secretKey: generateSecretKey(), vaultKey: encodeBase64Url(newVaultKey()),
};
if (!await exists(bundle)) await writeFile(bundle, JSON.stringify(state, null, 2) + "\n", { mode: 0o600, flag: "wx" });
if (!await exists(cert) || !await exists(key) || new Date(new X509Certificate(await readFile(cert)).validTo).getTime() < Date.now()) {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj",
    "/CN=localhost", "-addext", "basicConstraints=critical,CA:TRUE",
    "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
  await chmod(key, 0o600);
}
// Keep the installed pilot CA as the trust anchor. Rust TLS requires a separate
// end-entity certificate for each HTTPS listener, even on localhost.
const tls = await mkdtemp(join(mirror, ".pilot-tls-"));
const serverCert = join(tls, "server.pem"), serverKey = join(tls, "server-key.pem");
const csr = join(tls, "server.csr"), extensions = join(tls, "extensions");
await writeFile(extensions, `basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,IP:127.0.0.1
`, { mode: 0o600 });
execFileSync("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
  "-keyout", serverKey, "-out", csr], { stdio: "ignore" });
await chmod(serverKey, 0o600);
execFileSync("openssl", ["x509", "-req", "-in", csr, "-CA", cert, "-CAkey", key, "-days", "7",
  "-set_serial", "0x" + randomBytes(16).toString("hex"), "-extfile", extensions, "-out", serverCert], { stdio: "ignore" });
execFileSync("openssl", ["verify", "-CAfile", cert, "-purpose", "sslserver", "-verify_hostname", "localhost", serverCert],
  { stdio: "ignore" });
await ready;
if (!await exists(issuerState)) await writeFile(issuerState,
  JSON.stringify({ setup: server.createSetup(), stateKey: randomBytes(32).toString("hex") }) + "\n", { mode: 0o600, flag: "wx" });

const pgPort = 58790;
const socketServers: Server[] = [];
const syntheticIdentity = join(directory, "web-identity-" + randomUUID() + ".json");
const realtimeFile = join(mirror, "realtime-pusher.json");
const realtime = await exists(realtimeFile) ? await readTestPusherApp(realtimeFile) : undefined;
const privateOnly = /^sealed-[a-z0-9-]{8,23}$/u.test(pilotName);
if (privateOnly && realtime) throw new Error("A sealed pilot cannot use external services");
const activeProfile = realtime ? realtimeProfile : syntheticProfile;
if (Boolean(realtime) !== (basename(join(directory, "..")) === "realtime-https-pilots")) {
  throw new Error("Use separate state for Pusher acceptance");
}

const pg = new EmbeddedPostgres({ databaseDir: pgPath, port: pgPort, password: state.databasePassword, persistent: true,
  onLog() {}, onError() {} });
const dbUrl = (user: string, password: string, db: string) => `postgresql://${user}:${password}@127.0.0.1:${pgPort}/${db}`;
const owner = (db: string) => dbUrl("postgres", state.databasePassword, db);
const connect = (db: string) => postgres(owner(db), { ssl: "require", onnotice() {} });
const children: ChildProcess[] = [];
let started = false;
let closing = false;

function child(directory: string, args: string[], settings: NodeJS.ProcessEnv) {
  // Local executables and fixture-specific values are the entire child environment.
  const processRunner = spawn(process.execPath, args, { cwd: directory, stdio: "inherit", env: {
    PATH: process.env.PATH, HOME: process.env.HOME, TZ: "Asia/Ulaanbaatar", NODE_EXTRA_CA_CERTS: cert, ...settings,
  } });
  children.push(processRunner);
  return processRunner;
}

try {
  if (!await exists(join(pgPath, "PG_VERSION"))) {
    await pg.initialise();
    await writeFile(join(pgPath, "postgresql.conf"), "\nlisten_addresses = '127.0.0.1'\nssl = on\nssl_cert_file = '" +
      cert.replaceAll("'", "''") + "'\nssl_key_file = '" + key.replaceAll("'", "''") + "'\n", { flag: "a" });
  }
  await pg.start();
  started = true;
  const pgAdmin = connect("postgres");
  try {
    const [target] = await pgAdmin`select current_database() as database, host(inet_server_addr()) as address,
      inet_server_port() as port, current_setting('data_directory') as directory`;
    if (target.database !== "postgres" || target.address !== "127.0.0.1" || target.port !== pgPort ||
        target.directory !== pgPath) {
      throw new Error("Embedded PostgreSQL did not prove the expected cluster");
    }
    const names = await pgAdmin`select datname from pg_database where datname in ('life_pilot_auth', 'life_pilot_data')`;
    if (!names.some(row => row.datname === "life_pilot_auth")) await pgAdmin`create database life_pilot_auth`;
    if (!names.some(row => row.datname === "life_pilot_data")) await pgAdmin`create database life_pilot_data`;
    if (!/^[A-Za-z0-9_-]{43}$/u.test(state.verifierPassword)) throw new Error("Invalid fictional verifier password");
    const [role] = await pgAdmin`select 1 from pg_roles where rolname='life_pilot_verifier'`;
    if (!role) await pgAdmin.unsafe(`create role life_pilot_verifier login password '${state.verifierPassword}'`);
  } finally { await pgAdmin.end(); }

  const sql = connect("life_pilot_auth");
  try {
    const [initialized] = await sql`select to_regclass('life_auth.deployment') is not null as ready`;
    if (initialized.ready) {
      const [deployment] = await sql`select id from life_auth.deployment`;
      if (deployment?.id !== state.authority) throw new Error("Synthetic authority belongs to a different pilot");
    }
    if (!initialized.ready) {
      const scripts = await Promise.all(["staging/schema.sql", "production/lifecycle.sql", "production/authority.sql", "production/machine.sql", "production/trusted-device.sql"]
        .map(path => readFile(join(lab, path), "utf8")));
      const bootstrap = token(), recovery = token();
      await writeFile(join(directory, "test-recovery.txt"), recovery + "\n", { mode: 0o600 });
      await sql.begin(async tx => {
        for (const script of scripts) await tx.unsafe(script);
        await tx`insert into life_auth.deployment(id) values (${state.authority})`;
        await installAccount(tx, bootstrap, recovery);
        const [account] = await tx`select salt from life_auth.account where singleton`;
        const keys = await deriveAccountKeys(state.password, state.secretKey, decodeBase64Url(account.salt));
        try {
          const { setup } = JSON.parse(await readFile(issuerState, "utf8"));
          const pa = await startRegistration(keys.authentication, productionIdentity);
          const result = server.createRegistrationResponse({ serverSetup: setup, userIdentifier: productionIdentity.client,
            registrationRequest: pa.registrationRequest });
          await tx`update life_auth.account set opaque_record=${pa.finish(result.registrationResponse)}, bootstrap_digest=null where singleton`;
        } finally {
          keys.authentication.fill(0);
          keys.unlock.fill(0);
        }
        await tx.unsafe(`grant usage on schema life_auth to life_pilot_verifier;
          grant execute on function life_auth.check_app_session(uuid,bytea,boolean) to life_pilot_verifier;
          grant execute on function life_auth.authorize_realtime_session(uuid,bytea,boolean) to life_pilot_verifier;
          grant execute on function life_auth.realtime_recipients(uuid) to life_pilot_verifier;
          grant execute on function life_auth.revoke_app_web_session(uuid,bytea,bytea) to life_pilot_verifier;
          grant execute on function life_auth.check_sms_machine(uuid,bytea) to life_pilot_verifier`);
      });
    }
    await sql.unsafe(await readFile(join(lab, "authority/vault.sql"), "utf8"));
  } finally { await sql.end(); }

  const appDatabase = connect("life_pilot_data");
  try {
    await seedSyntheticDocuments(appDatabase, state.nonce, !realtime && !privateOnly);
    if (!privateOnly) await appDatabase.unsafe(shadowSchema);
    if (privateOnly) {
      const [marker] = await appDatabase`select to_regclass('life_vault_identity_v1') is not null as ready`;
      if (!marker.ready) await appDatabase.unsafe(vaultSchema(state.authority));
      await checkVaultStore(appDatabase, state.authority, true);
      const [result] = await appDatabase`select exists(select 1 from documents) or
        exists(select 1 from life_shadow_v1 where envelope->>'recordId' is distinct from 'life-private') as incompatible`;
      if (result.incompatible) throw new Error("Refusing a nonempty legacy workspace in a sealed pilot");
    }
  }
  finally { await appDatabase.end(); }

  if (realtime) {
    const proxy = createServer(client => {
      const upstream = connectSocket(join(mirror, "bridge", "pusher.sock"));
      for (const peer of [client, upstream]) {
        peer.on("error", () => peer.destroy());
        peer.on("close", () => { client.destroy(); upstream.destroy(); });
      }
      client.pipe(upstream).pipe(client);
    });
    socketServers.push(proxy);
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(58791, "127.0.0.1", resolve);
    });
  }
  child(lab, ["production/serve.ts"], {
    ...(privateOnly ? { LIFE_FINANCIAL_MODE: "encrypted-v1" } : {}),
    LIFE_ISSUER_VAULT_PILOT: "1", LIFE_SYNTHETIC_RUNTIME: directory,
    LIFE_SYNTHETIC_PARENT_NETWORK: process.env.LIFE_SYNTHETIC_PARENT_NETWORK,
    LIFE_SYNTHETIC_PARENT_MOUNT: process.env.LIFE_SYNTHETIC_PARENT_MOUNT,
    LIFE_SYNTHETIC_PARENT_PID: process.env.LIFE_SYNTHETIC_PARENT_PID,
    LIFE_ISSUER_DATABASE_URL: owner("life_pilot_auth"), LIFE_ISSUER_AUTHORITY: state.authority, LIFE_ISSUER_DATABASE_CA_FILE: cert,
    LIFE_ISSUER_ORIGIN: issuerOrigin, LIFE_ISSUER_WEB_ORIGIN: appOrigin, LIFE_ISSUER_GOOGLE_CLIENT_ID: audience,
    LIFE_ISSUER_TLS_CERT_FILE: serverCert, LIFE_ISSUER_TLS_KEY_FILE: serverKey, LIFE_ISSUER_STATE_FILE: issuerState,
    ...(realtime ? {
      ...realtimeProxy,
      LIFE_ISSUER_PUSHER_APP_ID: realtime.appId,
      LIFE_ISSUER_PUSHER_KEY: realtime.key,
      LIFE_ISSUER_PUSHER_SECRET: realtime.secret,
      LIFE_ISSUER_PUSHER_CLUSTER: realtime.cluster,
    } : {}),
  });
  const databaseUrl = owner("life_pilot_data");
  const verifierUrl = dbUrl("life_pilot_verifier", state.verifierPassword, "life_pilot_auth");
  await writeFile(syntheticIdentity, JSON.stringify({
    profile: activeProfile, id: state.nonce, runtime: directory, network: namespaceId(),
    databaseUrl, verifierUrl, authority: state.authority, legacyWeb: state.legacyWeb,
    legacyMobile: state.legacyMobile, legacySms: state.legacySms, caCertificate: cert,
    certificate: serverCert, certificateKey: serverKey, realtime, privateOnly,
  }), { flag: "wx", mode: 0o600 });
  const webEnv = {
    ...(privateOnly ? { LIFE_FINANCIAL_MODE: "encrypted-v1", LIFE_AUTH_V2_POLICY: "required" } : {}),
    NODE_EXTRA_CA_CERTS: cert, DOCUMENT_STORAGE: "legacy",
    LIFE_SYNTHETIC_PROFILE: activeProfile, LIFE_SYNTHETIC_IDENTITY_FILE: syntheticIdentity,
    LIFE_SYNTHETIC_PARENT_NETWORK: process.env.LIFE_SYNTHETIC_PARENT_NETWORK,
    LIFE_SYNTHETIC_PARENT_MOUNT: process.env.LIFE_SYNTHETIC_PARENT_MOUNT,
    LIFE_SYNTHETIC_PARENT_PID: process.env.LIFE_SYNTHETIC_PARENT_PID,
    LIFE_SYNTHETIC_WEB_TLS_CERT: serverCert, LIFE_SYNTHETIC_WEB_TLS_KEY: serverKey, DATABASE_URL: owner("life_pilot_data"),
    APP_PASSWORD: state.legacyWeb, SMS_SECRET: state.legacySms, MOBILE_SECRET: state.legacyMobile,
    LIFE_AUTH_V2_PILOT: "1", LIFE_AUTH_V2_LEGACY_UNTIL: new Date(Date.now() + 86_400_000).toISOString(),
    LIFE_AUTH_V2_ISSUER_ORIGIN: issuerOrigin, LIFE_AUTH_V2_WEB_ORIGIN: appOrigin,
    LIFE_AUTH_V2_AUTHORITY: state.authority, LIFE_AUTH_V2_CA_PEM: await readFile(cert, "utf8"),
    LIFE_AUTH_V2_DATABASE_URL: verifierUrl,
    ...(realtime ? {
      ...realtimeProxy,
      LIFE_PUSHER_PRIVATE: "1",
      PUSHER_APP_ID: realtime.appId,
      PUSHER_KEY: realtime.key,
      PUSHER_SECRET: realtime.secret,
      PUSHER_CLUSTER: realtime.cluster,
    } : {}),
  };
  validateSyntheticWeb(webEnv, web);
  child(web, ["node_modules/vite/bin/vite.js", "dev", "--port", "8791"], webEnv);
  for (const [name, port] of [["issuer", 8790], ["web", 8791]] as const) {
    const server = createServer(client => {
      const backend = connectSocket(port, "127.0.0.1");
      client.once("error", () => backend.destroy());
      backend.once("error", () => client.destroy());
      client.pipe(backend).pipe(client);
    });
    socketServers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(join(mirror, "bridge", name + ".sock"), resolve);
    });
  }
  console.log("HTTPS pilot: " + appOrigin + " · profile: " + activeProfile);
  await new Promise<void>((resolve, reject) => {
    for (const processRunner of children) {
      processRunner.once("error", reject);
      processRunner.once("exit", code => { if (!closing) reject(new Error("Pilot process exited (" + code + ")")); });
    }
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
    process.stdin.once("end", resolve);
    process.stdin.resume();
  });
} finally {
  closing = true;
  for (const server of socketServers) server.close();
  for (const processRunner of children) processRunner.kill("SIGTERM");
  await rm(syntheticIdentity, { force: true });
  if (started) await pg.stop();
}
