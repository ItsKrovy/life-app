import { spawn } from "node:child_process";
import { chmod, cp, lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { namespaceCommand, namespaceId, rejectInheritedCredentials } from "./isolation.ts";

if (process.platform !== "linux" || process.argv.length > 3) throw new Error("The synthetic pilot requires Linux or WSL");
rejectInheritedCredentials(process.env);
const name = process.argv[2] ?? "default";
if (!/^[a-z0-9-]{1,30}$/u.test(name)) throw new Error("Use a short synthetic pilot name");
const lab = fileURLToPath(new URL("..", import.meta.url));
const repo = join(lab, "..");
const state = join(lab, ".staging", "isolated-https-pilots", name);
await mkdir(state, { recursive: true, mode: 0o700 });
for (const path of [join(lab, ".staging"), join(state, ".."), state]) {
  const metadata = await lstat(path);
  if (!metadata.isDirectory() || metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) !== 0) {
    throw new Error("Synthetic pilot state must use owner-only directories");
  }
}
const run = await mkdtemp("/tmp/life-isolated-");
await chmod(run, 0o700);
const sockets = new Set<Socket>();
const gateways: Server[] = [];

async function mirror(path: string) {
  await cp(join(repo, path), join(run, path), { recursive: true, filter: async source =>
    !basename(source).startsWith(".") && basename(source) !== "node_modules" && !(await lstat(source)).isSymbolicLink(),
  });
}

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
  await Promise.all([
    ...["web/src", "web/public", "web/vite.config.ts", "web/tsconfig.json", "web/package.json", "shared",
      "security-v2/authority", "security-v2/staging/schema.sql", "security-v2/staging/style.css", "security-v2/staging/profile.ts",
      "security-v2/production", "security-v2/development", "security-v2/vault.ts",
      "security-v2/pake-client.ts", "security-v2/owner.ts", "security-v2/package.json"].map(mirror),
  ]);
  await Promise.all(["web", "security-v2"].map(project => cp(
    join(repo, project, "node_modules"), join(run, project, "node_modules"), {
      recursive: true, verbatimSymlinks: true,
      filter: path => !/^(?:\.env(?:\.|$)|\.nitro$|\.vite(?:-|$)|\.cache$)/u.test(basename(path)),
    },
  )));
  // Reserve public TLS listeners first. The database port is never forwarded.
  await gateway(8790, join(run, "issuer.sock"));
  await gateway(8791, join(run, "web.sock"));
  const [sandbox, args] = namespaceCommand(process.execPath, [join(run, "security-v2", "development", "pilot-server.ts"), name]);
  const child = spawn(sandbox, args, {
    cwd: run, stdio: "inherit", env: {
      PATH: process.env.PATH, TZ: "Asia/Ulaanbaatar", HOME: run,
      LIFE_SYNTHETIC_RUNTIME: state, LIFE_SYNTHETIC_MIRROR: run, LIFE_SYNTHETIC_PARENT_NETWORK: namespaceId(),
    },
  });
  const stop = () => child.kill("SIGTERM");
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error("The isolated pilot stopped without starting safely")));
  });
} finally {
  for (const socket of sockets) socket.destroy();
  for (const server of gateways) server.close();
  await rm(run, { recursive: true, force: true });
}
