import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  assertIsolatedNetwork, matchesSyntheticRequest, namespaceId,
  rejectDotenv, rejectInheritedCredentials, validateSyntheticWeb,
} from "./isolation.ts";
import { mirrorSource, sandboxCommand } from "./sandbox.ts";
import { createTestPusherProxy } from "./realtime-acceptance.ts";

const execute = promisify(execFile);

test("production provider and authentication settings refuse synthetic startup", async () => {
  for (const key of [
    "DATABASE_URL", "PGHOST", "DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET",
    "REPLICA_URL", "REPLICA_NAMESPACE", "STORAGE_NAMESPACE", "BLOB_READ_WRITE_TOKEN",
    "CLOUDFLARE_API_TOKEN", "PUSHER_CLUSTER", "PUSHER_SECRET", "RESEND_API_KEY", "APP_PASSWORD",
    "LIFE_FINANCIAL_MODE", "LIFE_VAULT_DATABASE_URL", "LIFE_VAULT_CA_PEM", "MOBILE_SECRET", "SMS_SECRET", "LIFE_AUTH_V2_DATABASE_URL", "LIFE_ISSUER_DATABASE_URL", "LIFE_ISSUER_PUSHER_SECRET", "LIFE_ISSUER_VAULT_PILOT",
    "LIFE_SYNTHETIC_PROFILE", "NODE_TLS_REJECT_UNAUTHORIZED", "HTTPS_PROXY", "https_proxy", "NODE_USE_ENV_PROXY",
  ]) {
    assert.throws(() => rejectInheritedCredentials({ [key]: "fixture" }), { message: new RegExp(key) });
  }
  await assert.rejects(execute(process.execPath, ["development/pilot.ts", "misconfigured"], {
    env: { PATH: process.env.PATH, COORDINATOR_URL: "https://unreachable.invalid" },
    timeout: 5000,
  }), { stderr: /Remove inherited settings.*COORDINATOR_URL/ });
  assert.equal(validateSyntheticWeb({ DATABASE_URL: "intentionally configured normal web" }), null);
});

test("dotenv variants and a synthetic profile outside the namespace are rejected", async () => {
  const directory = await mkdtemp(join(tmpdir(), "life-dotenv-check-"));
  try {
    await writeFile(join(directory, ".env.example"), "DOCUMENT_STORAGE=coordinator\n");
    assert.throws(() => rejectDotenv(directory), /contains a dotenv file/);
    await rm(join(directory, ".env.example"));
    for (const filename of [".env", ".env.local", ".env.development", ".env.development.local"]) {
      const config = join(directory, filename);
      await writeFile(config, "DOCUMENT_STORAGE=coordinator\n");
      assert.throws(() => rejectDotenv(directory), /contains a dotenv file/);
      await rm(config);
    }
    assert.doesNotThrow(() => rejectDotenv(directory));
    assert.throws(() => assertIsolatedNetwork(namespaceId()), /separate loopback-only/);
    await assert.rejects(execute(process.execPath, ["development/pilot-server.ts", "misconfigured"], {
      env: { PATH: process.env.PATH, LIFE_SYNTHETIC_PARENT_NETWORK: namespaceId() },
      timeout: 5000,
    }), { stderr: /separate loopback-only network namespace/ });
    await assert.rejects(execute(process.execPath, ["development/fixtures.ts", "expense", "misconfigured"], {
      env: { PATH: process.env.PATH },
      timeout: 5000,
    }), { stderr: /separate loopback-only network namespace/ });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SMS fixture identity must match and is rejected by the normal route", () => {
  const fixture = { id: "synthetic-nonce" };
  assert.equal(matchesSyntheticRequest(fixture, null), false);
  assert.equal(matchesSyntheticRequest(fixture, "wrong-nonce"), false);
  assert.equal(matchesSyntheticRequest(fixture, fixture.id), true);
  assert.equal(matchesSyntheticRequest(null, fixture.id), false);
  assert.equal(matchesSyntheticRequest(null, null), true);
});

test("the launcher namespace cannot reach host database, coordinator or Pusher listeners", async () => {
  const requests: string[] = [];
  const host = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.end("host");
  });
  const mirror = await mkdtemp(join(tmpdir(), "life-network-check-"));
  await new Promise<void>((resolve, reject) => {
    host.once("error", reject);
    host.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = host.address();
    assert.ok(address && typeof address !== "string");
    const endpoints = ["/database", "/coordinator", "/pusher"];
    const base = "http://127.0.0.1:" + address.port;
    const urls = endpoints.map(endpoint => base + endpoint);
    const check = `
      import assert from "node:assert/strict";
      import { readlinkSync } from "node:fs";
      import { networkInterfaces } from "node:os";
      assert.notEqual(readlinkSync("/proc/self/ns/net"), process.argv[1]);
      assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
      for (const url of process.argv.slice(2)) {
        await assert.rejects(fetch(url, { signal: AbortSignal.timeout(2000) }),
          error => error.cause?.code === "ECONNREFUSED");
      }
    `;
    const [binary, args] = sandboxCommand(mirror, ["--input-type=module", "-e", check, namespaceId(), ...urls]);
    await execute(binary, args, { env: {}, timeout: 8000 });
    assert.deepEqual(requests, []);
    for (const url of urls) assert.equal(await (await fetch(url)).text(), "host");
    assert.deepEqual(requests, endpoints);
  } finally {
    await rm(mirror, { recursive: true, force: true });
    host.closeAllConnections();
    await new Promise<void>(resolve => host.close(() => resolve()));
  }
});

test("synthetic processes cannot read host environment files, home directories or process roots", async () => {
  const directory = await mkdtemp(join(tmpdir(), "life-filesystem-check-"));
  try {
    const checkout = join(directory, "checkout");
    const hostSecret = join(checkout, ".env");
    const mirror = join(directory, "mirror");
    await mkdir(checkout);
    await writeFile(hostSecret, "fake production credential", { mode: 0o600 });
    await writeFile(join(checkout, "app.txt"), "synthetic fixture");
    await symlink(hostSecret, join(checkout, "symlink-to-host"));
    await mirrorSource(directory, mirror, ["checkout"]);
    await mirrorSource(".", mirror, ["development/isolation.ts", "development/realtime-acceptance.ts"]);
    const check = `
      import assert from "node:assert/strict";
      import { readFileSync, readlinkSync } from "node:fs";
      import { assertSyntheticSandbox } from "/work/development/isolation.ts";
      const [secret, hostPid, hostNetwork, hostMount, hostPidNamespace] = process.argv.slice(1);
      assert.equal(process.env.FAKE_HOST_CREDENTIAL, undefined);
      assert.equal(readFileSync("/work/checkout/app.txt", "utf8"), "synthetic fixture");
      assert.notEqual(readlinkSync("/proc/self/ns/mnt"), hostMount);
      assert.notEqual(readlinkSync("/proc/self/ns/pid"), hostPidNamespace);
      assert.doesNotThrow(() => assertSyntheticSandbox({ LIFE_SYNTHETIC_PARENT_NETWORK: hostNetwork,
        LIFE_SYNTHETIC_PARENT_MOUNT: hostMount, LIFE_SYNTHETIC_PARENT_PID: hostPidNamespace }));
      assert.throws(() => assertSyntheticSandbox({ LIFE_SYNTHETIC_PARENT_NETWORK: hostNetwork }),
        /separate filesystem and process namespaces/);
      for (const path of [secret, "/work/checkout/.env", "/work/checkout/symlink-to-host", "/proc/" + hostPid + "/root" + secret]) {
        assert.throws(() => readFileSync(path), { code: "ENOENT" });
      }
    `;
    const [binary, args] = sandboxCommand(mirror, ["--input-type=module", "-e", check,
      hostSecret, String(process.pid), namespaceId(), namespaceId("mnt"), namespaceId("pid")]);
    await execute(binary, args, { env: { FAKE_HOST_CREDENTIAL: "fake" }, timeout: 8000 });
    assert.equal(await readFile(hostSecret, "utf8"), "fake production credential");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("realtime proxy refuses arbitrary hosts, non-TLS ports and ordinary HTTP", async () => {
  const proxy = createTestPusherProxy("ap1");
  try {
    await new Promise<void>(resolve => proxy.listen(0, "127.0.0.1", resolve));
    const address = proxy.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port;
    assert.equal((await fetch(base)).status, 405);
    for (const target of ["127.0.0.1:443", "www.googleapis.com:443", "api-ap1.pusher.com:80"]) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const probe = request(base, { method: "CONNECT", path: target, signal: AbortSignal.timeout(2000) });
        probe.once("error", reject);
        probe.once("connect", (response, socket) => {
          socket.destroy();
          resolve(response.statusCode);
        });
        probe.end();
      });
      assert.equal(status, 403);
    }
  } finally {
    proxy.closeAllConnections();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
  }
});
