import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { assertSyntheticSandbox, rejectDotenv, rejectInheritedCredentials } from "./isolation.ts";
import { mirrorDependencies, mirrorSource, sandboxCommand, sandboxWork } from "./sandbox.ts";

// Exercise the built server without a database, issuer, dotenv files or host network.
// The temporary source and dependency trees are discarded even on a test failure.
async function runIsolated() {
  rejectInheritedCredentials(process.env);
  const dir = await mkdtemp(join(tmpdir(), "life-encrypted-web-"));
  const mirror = join(dir, "source");
  try {
    const state = await mkdtemp(join(dir, "runtime-"));
    await Promise.all([
      mirrorSource("..", mirror, [
        "web/src", "web/scripts", "web/public", "web/tsconfig.json", "web/package.json", "web/vercel.json", "web/vite.config.ts",
        "security-v2/authority", "security-v2/production", "security-v2/development", "security-v2/staging",
        "security-v2/vault.ts", "security-v2/shadow.ts", "security-v2/shadow-store.ts", "security-v2/empty-spend.json",
        "security-v2/shadow-paths.json", "security-v2/vault-approval.ts", "security-v2/pake-client.ts",
        "security-v2/owner.ts", "security-v2/package.json",
      ]),
      ...["security-v2", "web"].map(project => mirrorDependencies(join("..", project), join(mirror, project))),
    ]);
    const [bin, args] = sandboxCommand(mirror, ["../security-v2/development/test-encrypted-web.ts", "--inside"], {
      directory: join(sandboxWork, "web"), state, browserCache: join(homedir(), ".cache", "ms-playwright"),
    });
    const child = spawnSync(bin, args, { env: {}, stdio: ["ignore", "inherit", "inherit"] });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function verify() {
  assertSyntheticSandbox(process.env);
  assert.equal(process.cwd(), join(sandboxWork, "web"));
  rejectDotenv(process.cwd());
  const { PATH, HOME, TZ } = process.env;
  const env = { PATH, HOME, TZ };
  for (const args of [["scripts/run-tests.mjs"], ["scripts/prepare-speedup-ocr.mjs"], ["scripts/build-private.mjs"], ["scripts/test-private.mjs"], ["node_modules/vite/bin/vite.js", "build"]]) {
    const result = spawnSync(process.execPath, args, { env: args[0] === "scripts/test-private.mjs" ? process.env : env, stdio: ["ignore", "inherit", "inherit"] });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, args[0]);
  }

  for (const [mode, code] of [["encrypted-v1", 404], ["wrong-mode", 503]] as const) {
    const service = spawn(process.execPath, [".output/server/index.mjs"], {
      env: { ...env, HOST: "127.0.0.1", PORT: "8601", LIFE_FINANCIAL_MODE: mode,
        RELEASE_WEBHOOK_SECRET: "fixture-secret-of-adequate-length",
        LIFE_AUTH_V2_POLICY: "required", LIFE_AUTH_V2_ISSUER_ORIGIN: "https://issuer.example.invalid",
        LIFE_AUTH_V2_WEB_ORIGIN: "https://hub.example.invalid", LIFE_AUTH_V2_AUTHORITY: "11111111-2222-4333-8444-555555555555" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const exit = new Promise<void>((resolve, reject) => {
      service.once("exit", () => resolve());
      service.once("error", reject);
    });
    try {
      const origin = "http://127.0.0.1:8601";
      let root: Response | undefined;
      for (let i = 0; i < 100 && service.exitCode === null; i++) {
        try { root = await fetch(origin + "/", { redirect: "manual", signal: AbortSignal.timeout(2000) }); break; }
        catch { await wait(100); }
      }
      assert.ok(root);
      assert.equal(root.status, code === 404 ? 303 : 503);
      if (code === 404) assert.equal(root.headers.get("location"), "/api/security-v2/portal");
      const entry = await fetch(origin + "/workspace", { redirect: "manual" });
      assert.equal(entry.status, mode === "encrypted-v1" ? 303 : 503);
      const workspace = await fetch(origin + "/workspace", {
        headers: { cookie: "__Host-life-v2-access=" + "x".repeat(43) }, redirect: "manual",
      });
      assert.equal(workspace.status, mode === "encrypted-v1" ? 200 : 503);
      if (workspace.ok) {
        assert.equal(workspace.headers.get("cache-control"), "no-store");
        assert.match(workspace.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/u);
        assert.match(await workspace.text(), /Нүүр рүү орох/u);
        for (const asset of ["workspace.js", "workspace.css", "frame.html"]) {
          const response = await fetch(origin + "/life-private/" + asset);
          assert.equal(response.status, 200, asset);
          const body = await response.text();
          if (asset === "frame.html") assert.match(body, /connect-src 'none'/u);
          assert.ok(body.length > 500, asset);
        }
      }
      // No signature or public key. The two allowed methods must reach their
      // own checks without contacting R2, Postgres or Pusher.
      for (const [method, path, status, error] of [
        ["POST", "/api/releases/notify", 401, "Invalid or expired release signature."],
        ["GET", "/api/releases/download", 503, "Desktop downloads are unavailable."],
        ["GET", "/api/releases/notify", 404, "encrypted_only"],
        ["POST", "/api/releases/download", 404, "encrypted_only"],
        ["POST", "/api/releases/notify/extra", 404, "encrypted_only"],
      ] as const) {
        const response = await fetch(origin + path, { method, redirect: "manual", signal: AbortSignal.timeout(3000) });
        assert.equal(response.status, mode === "encrypted-v1" ? status : 503, method + " " + path);
        assert.equal((await response.json()).error, mode === "encrypted-v1" ? error : "vault_unavailable");
      }
      for (const path of ["/api", "/api/kotlin", "/api/kotlin?module=sms-relay", "/api/kotlin?module=quick-command",
        "/api/reports/dispatch", "/api/cj", "/api/security-v2/shadow-source", "/_serverFn/test"]) {
        for (const method of ["GET", "POST"]) {
          const response = await fetch(origin + path, { method, redirect: "manual", signal: AbortSignal.timeout(3000) });
          assert.equal(response.status, code, path + " " + method);
          assert.equal((await response.json()).error, code === 404 ? "encrypted_only" : "vault_unavailable");
        }
      }
      console.log("Built entry point passed " + mode + " request matrix.");
    } finally {
      service.kill("SIGTERM");
      await exit;
    }
  }
}

if (process.argv[2] === "--inside") await verify();
else await runIsolated();
