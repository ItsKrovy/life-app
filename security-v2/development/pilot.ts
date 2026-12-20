import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rejectInheritedCredentials } from "./isolation.ts";
import { createTestPusherProxy, readTestPusherApp } from "./realtime-acceptance.ts";
import { mirrorDependencies, mirrorSource, sandboxCommand, sandboxWork } from "./sandbox.ts";

if (process.platform !== "linux") throw new Error("The synthetic pilot requires Linux or WSL");
rejectInheritedCredentials(process.env);
const [, , name = "default", mode, pusherFile, productionAppId, ...unexpected] = process.argv;
if (unexpected.length || (mode !== undefined &&
    (mode !== "--realtime" || !pusherFile || !/^[1-9]\d*$/u.test(productionAppId ?? "")))) {
  throw new Error("Use a pilot name, optionally followed by --realtime <test-app.json> <production-app-id>");
}
const pusher = pusherFile ? await readTestPusherApp(pusherFile) : null;
if (pusher && pusher.appId === productionAppId) throw new Error("The realtime app must be distinct from production");
if (!/^[a-z0-9-]{1,30}$/u.test(name)) throw new Error("Use a short synthetic pilot name");
if (name.startsWith("sealed-") && (pusher || !/^sealed-[a-z0-9-]{8,23}$/u.test(name)))
  throw new Error("Use a fresh sealed- name without external services");
const lab = fileURLToPath(new URL("..", import.meta.url));
const repo = join(lab, "..");
const state = join(lab, ".staging", pusher ? "realtime-https-pilots" : "isolated-https-pilots", name);
await mkdir(state, { recursive: true, mode: 0o700 });
for (const path of [join(lab, ".staging"), join(state, ".."), state]) {
  const metadata = await lstat(path);
  if (!metadata.isDirectory() || metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) !== 0) {
    throw new Error("Synthetic pilot state must use owner-only directories");
  }
}
const run = await mkdtemp("/tmp/life-isolated-");
const bridge = join(run, "bridge");
const locator = join(state, "bridge");
const pendingLocator = join(state, "bridge-" + randomUUID());
let located = false;
const sockets = new Set<Socket>();
const gateways: Server[] = [];
const pusherProxy = pusher && createTestPusherProxy(pusher.cluster);

async function gateway(port: number, connectionPath: string) {
  const server = createServer(connection => {
    const isolated = connect(connectionPath);
    for (const peer of [connection, isolated]) {
      sockets.add(peer);
      peer.once("close", () => { sockets.delete(peer); connection.destroy(); isolated.destroy(); });
      peer.once("error", () => { connection.destroy(); isolated.destroy(); });
      peer.setTimeout(120_000, () => peer.destroy());
    }
    connection.pipe(isolated).pipe(connection);
  });
  gateways.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

try {
  await mkdir(bridge, { mode: 0o700 });
  await Promise.all([
    mirrorSource(repo, run, ["web/src", "web/public", "web/vite.config.ts", "web/tsconfig.json", "web/package.json",
      "security-v2/authority", "security-v2/staging/schema.sql", "security-v2/staging/style.css", "security-v2/staging/profile.ts",
      "security-v2/production", "security-v2/development", "security-v2/vault.ts", "security-v2/shadow.ts", "security-v2/shadow-store.ts", "security-v2/shadow-paths.json", "security-v2/empty-spend.json", "security-v2/vault-approval.ts",
      "security-v2/pake-client.ts", "security-v2/owner.ts", "security-v2/package.json"]),
    ...["web", "security-v2"].map(project => mirrorDependencies(join(repo, project), join(run, project))),
  ]);
  // The host and sandboxed test clients can reach these TLS listeners.
  await gateway(8790, join(bridge, "issuer.sock"));
  await gateway(8791, join(bridge, "web.sock"));
  if (pusher && pusherProxy) {
    await writeFile(join(run, "realtime-pusher.json"), JSON.stringify(pusher), { mode: 0o600, flag: "wx" });
    await new Promise<void>((resolve, reject) => {
      pusherProxy.once("error", reject);
      pusherProxy.listen(join(bridge, "pusher.sock"), resolve);
    });
  }
  await writeFile(pendingLocator, bridge, { mode: 0o600, flag: "wx" });
  await rename(pendingLocator, locator);
  located = true;
  const [sandbox, args] = sandboxCommand(run, [join(sandboxWork, "security-v2", "development", "pilot-server.ts"), name], { state });
  const child = spawn(sandbox, args, { cwd: run, stdio: ["pipe", "inherit", "inherit"], env: {}, detached: true });
  const stop = () => child.stdin.end();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error("The isolated pilot stopped without starting safely")));
  });
} finally {
  if (located) await rm(locator, { force: true });
  await rm(pendingLocator, { force: true });
  for (const socket of sockets) socket.destroy();
  for (const server of gateways) server.close();
  pusherProxy?.close();
  await rm(run, { recursive: true, force: true });
}
