import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  assertIsolatedNetwork, matchesSyntheticRequest, namespaceCommand, namespaceId,
  rejectDotenv, rejectInheritedCredentials, validateSyntheticWeb,
} from "./isolation.ts";

const execute = promisify(execFile);

test("production provider and authentication settings refuse synthetic startup", async () => {
  for (const key of [
    "DATABASE_URL", "PGHOST", "DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET",
    "REPLICA_URL", "REPLICA_NAMESPACE", "STORAGE_NAMESPACE", "BLOB_READ_WRITE_TOKEN",
    "CLOUDFLARE_API_TOKEN", "PUSHER_CLUSTER", "PUSHER_SECRET", "RESEND_API_KEY", "APP_PASSWORD",
    "MOBILE_SECRET", "SMS_SECRET", "LIFE_AUTH_V2_DATABASE_URL", "LIFE_ISSUER_DATABASE_URL",
    "LIFE_SYNTHETIC_PROFILE", "NODE_TLS_REJECT_UNAUTHORIZED",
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
    const [binary, args] = namespaceCommand(process.execPath, ["--input-type=module", "-e", check, namespaceId(), ...urls]);
    await execute(binary, args, { env: { PATH: process.env.PATH }, timeout: 8000 });
    assert.deepEqual(requests, []);
    for (const url of urls) assert.equal(await (await fetch(url)).text(), "host");
    assert.deepEqual(requests, endpoints);
  } finally {
    host.closeAllConnections();
    await new Promise<void>(resolve => host.close(() => resolve()));
  }
});
