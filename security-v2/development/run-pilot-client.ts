import { spawnSync } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rejectInheritedCredentials } from "./isolation.ts";
import { mirrorDependencies, mirrorSource, sandboxCommand } from "./sandbox.ts";

rejectInheritedCredentials(process.env);
const [, , mode, ...args] = process.argv;
const name = args[mode === "sms" ? 1 : 0] ?? "default";
if ((mode !== "sms" && mode !== "smoke" && mode !== "shadow") || !/^[a-z0-9-]{1,30}$/u.test(name) || args.length > (mode === "sms" ? 2 : 1)) {
  throw new Error("Choose a pilot name and supported scenario");
}
const lab = fileURLToPath(new URL("..", import.meta.url));
const repo = join(lab, "..");
const state = join(".staging", "isolated-https-pilots", name);
const directory = join(lab, state);
const locator = join(directory, "bridge");
for (const file of [locator, join(directory, "localhost.pem"), join(directory, "test-login.json")]) {
  const info = await lstat(file);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o022) !== 0) {
    throw new Error("Unexpected synthetic pilot state");
  }
}
const bridge = await readFile(locator, "utf8");
if (!/^\/tmp\/life-isolated-[A-Za-z0-9]{6}\/bridge$/u.test(bridge)) throw new Error("Invalid pilot bridge");
const bridgeDir = await lstat(bridge);
if (!bridgeDir.isDirectory() || bridgeDir.uid !== process.getuid?.() || (bridgeDir.mode & 0o077) !== 0) {
  throw new Error("Invalid pilot bridge directory");
}
for (const name of ["issuer.sock", "web.sock"]) {
  if (!(await lstat(join(bridge, name))).isSocket()) throw new Error("The selected pilot is not listening yet");
}

const mirror = await mkdtemp("/tmp/life-isolated-client-");
try {
  const identity = join(mirror, "security-v2", state);
  await mkdir(identity, { recursive: true, mode: 0o700 });
  await Promise.all([
    mirrorSource(repo, mirror, ["security-v2/development", "security-v2/package.json", "web/src/modules/spend/types.ts",
      ...(mode === "shadow" ? ["security-v2/authority/profile.ts", "security-v2/pake-client.ts", "security-v2/vault.ts",
        "security-v2/shadow.ts", "security-v2/shadow-paths.json", "security-v2/empty-spend.json", "security-v2/vault-approval.ts", "security-v2/production/portal-vault.ts"] : [])]),
    ...["localhost.pem", "test-login.json"].map(file => copyFile(join(directory, file), join(identity, file))),
    ...(mode !== "sms" ? [mirrorDependencies(lab, join(mirror, "security-v2"))] : []),
  ]);
  const [binary, params] = sandboxCommand(mirror, ["development/client-bridge.ts", mode, ...args], {
    directory: "/work/security-v2",
    browserCache: mode !== "sms" ? join(homedir(), ".cache", "ms-playwright") : undefined,
    bridge,
  });
  const result = spawnSync(binary, params, { env: {}, stdio: ["ignore", "inherit", "inherit"] });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(mirror, { recursive: true, force: true });
}
