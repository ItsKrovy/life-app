import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import Pusher from "pusher";
import { getSql } from "../db/client";
import { handleEncryptedHub } from "../encrypted-hub.server";

test("encrypted hub verifies WPF releases and persists only the delivery receipt", async t => {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const directory = await mkdtemp(join(tmpdir(), "life-release-"));
  const previous = process.env;
  let pg: EmbeddedPostgres | undefined;
  let sql: ReturnType<typeof getSql> | undefined;
  t.after(async () => {
    process.env = previous;
    await sql?.end();
    await pg?.stop();
    await rm(directory, { recursive: true, force: true });
  });
  const cert = join(directory, "server.crt"), key = join(directory, "server.key");
  execFileSync("openssl", ["req", "-new", "-x509", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-keyout", key, "-out", cert], { stdio: "ignore" });
  await chmod(key, 0o600);
  const password = randomBytes(24).toString("hex");
  pg = new EmbeddedPostgres({ databaseDir: join(directory, "db"), port: address.port, password, persistent: false,
    postgresFlags: ["-c", "ssl=on", "-c", `ssl_cert_file=${cert}`, "-c", `ssl_key_file=${key}`],
    onLog() {}, onError() {} });
  await pg.initialise();
  await pg.start();
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const secret = randomBytes(32).toString("hex");
  process.env = {
    ...previous, DATABASE_URL: `postgres://postgres:${password}@127.0.0.1:${address.port}/postgres`,
    DESKTOP_RELEASE_PUBLIC_KEY: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    RELEASE_WEBHOOK_SECRET: secret, PUSHER_APP_ID: "1", PUSHER_KEY: "key", PUSHER_SECRET: "secret", PUSHER_CLUSTER: "ap4",
  };
  sql = getSql();

  const version = "3.0.1", runId = "23", runNumber = 12;
  const path = `desktop-v2/packages/${version}/${runId}-1-aaaaaaaaaaaaaaaa/`;
  const installer = { fileName: `Life-WPF-${version}-x64-setup.exe`, size: 20 };
  const asset = { PackageId: "LifeWpf", Version: version, Type: "Full", Size: 30,
    FileName: `LifeWpf-${version}-stable-full.nupkg` };
  const payload = Buffer.from(JSON.stringify({
    schema: 1, version, runId, runNumber, directory: path, installer, feed: { Assets: [asset] },
  }));
  const manifest = { payload: payload.toString("base64"), signature: sign("sha256", payload, privateKey).toString("base64") };
  const downloads = "https://download.glpzghoo.space/";
  const sizes = new Map([[downloads + path + installer.fileName, installer.size], [downloads + path + asset.FileName, asset.Size]]);
  const fetch = t.mock.method(globalThis, "fetch", async (input: URL, options: RequestInit) => {
    assert.equal(input.origin + "/", downloads);
    if (input.pathname === "/desktop-v2/latest.json") return Response.json(manifest);
    assert.equal(options.method, "HEAD");
    const size = sizes.get(input.href);
    assert.ok(size);
    return new Response(null, { headers: { "content-length": String(size) } });
  });
  let available = false;
  const pusher = t.mock.method(Pusher.prototype, "trigger", async () => {
    if (!available) throw new Error("Simulated Pusher outage");
  });
  const url = "https://example.test/api/releases/";
  const send = (id = runId) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ version, runId: id });
    const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
    return handleEncryptedHub(new Request(url + "notify", { method: "POST", body,
      headers: { "x-life-release-timestamp": timestamp, "x-life-release-signature": signature } }));
  };
  assert.equal((await handleEncryptedHub(new Request(url + "notify", { method: "POST" }))).status, 401);
  assert.equal(fetch.mock.callCount(), 0);
  const download = await handleEncryptedHub(new Request(url + "download"));
  assert.equal(download.status, 302);
  assert.equal(download.headers.get("location"), downloads + path + installer.fileName);
  assert.equal((await send("24")).status, 409);
  assert.equal(pusher.mock.callCount(), 0);
  assert.equal((await send()).status, 503);
  assert.equal(pusher.mock.callCount(), 1);
  available = true;
  assert.deepEqual(await (await send()).json(), { status: "sent", version });
  assert.deepEqual(await (await send()).json(), { status: "duplicate", version });
  assert.equal(pusher.mock.callCount(), 2);
  assert.deepEqual(pusher.mock.calls[1]?.arguments, ["desktop-updates", "desktop-update-available", { version }]);
  const tables = await sql`select tablename from pg_tables where schemaname = 'public'`;
  assert.deepEqual(tables.map(row => row.tablename), ["desktop_release_notifications"]);
});
