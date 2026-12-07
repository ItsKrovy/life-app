import { cp, lstat } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { namespaceId } from "./isolation.ts";

export const sandboxWork = "/work";

export function sandboxCommand(mirror: string, args: string[], options: {
  directory?: string;
  state?: string;
  browserCache?: string;
  bridge?: string;
} = {}) {
  const hosts = join(mirror, ".sandbox-hosts");
  writeFileSync(hosts, "127.0.0.1 localhost\n::1 localhost\n", { flag: "wx", mode: 0o600 });
  const settings = {
    PATH: "/toolchain/bin:/usr/bin",
    HOME: "/home/synthetic",
    TZ: "Asia/Ulaanbaatar",
    ...(options.state || options.bridge ? {
      LIFE_SYNTHETIC_PARENT_NETWORK: namespaceId(),
      LIFE_SYNTHETIC_PARENT_MOUNT: namespaceId("mnt"),
      LIFE_SYNTHETIC_PARENT_PID: namespaceId("pid"),
    } : {}),
    ...(options.state ? { LIFE_SYNTHETIC_RUNTIME: options.state, LIFE_SYNTHETIC_MIRROR: sandboxWork } : {}),
    ...(options.browserCache ? { PLAYWRIGHT_BROWSERS_PATH: "/browsers" } : {}),
  };
  return ["/usr/bin/bwrap", [
    "--unshare-user", "--disable-userns", "--unshare-net", "--unshare-pid", "--unshare-ipc",
    "--new-session", "--die-with-parent", "--clearenv",
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/dev/shm", "--tmpfs", "/tmp", "--dir", settings.HOME,
    "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
    "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/sbin", "/sbin",
    "--ro-bind", "/etc/passwd", "/etc/passwd", "--ro-bind", "/etc/group", "/etc/group",
    "--ro-bind", hosts, "/etc/hosts",
    "--ro-bind-try", "/etc/fonts", "/etc/fonts", "--ro-bind-try", "/etc/ssl/openssl.cnf", "/etc/ssl/openssl.cnf",
    "--ro-bind", process.execPath, "/toolchain/bin/node", "--bind", mirror, sandboxWork,
    ...(options.state ? ["--bind", options.state, options.state] : []),
    ...(options.browserCache ? ["--ro-bind", options.browserCache, "/browsers"] : []),
    ...(options.bridge ? ["--ro-bind", options.bridge, "/pilot-bridge"] : []),
    ...Object.entries(settings).flatMap(([key, value]) => ["--setenv", key, value]),
    "--chdir", options.directory ?? sandboxWork, "--", "/toolchain/bin/node", ...args,
  ]] as const;
}

export async function mirrorSource(source: string, target: string, paths: readonly string[]) {
  await Promise.all(paths.map(path => cp(join(source, path), join(target, path), {
    recursive: true,
    filter: async entry => !basename(entry).startsWith(".") && basename(entry) !== "node_modules" &&
      !(await lstat(entry)).isSymbolicLink(),
  })));
}

export function mirrorDependencies(source: string, target: string) {
  return cp(join(source, "node_modules"), join(target, "node_modules"), {
    recursive: true,
    verbatimSymlinks: true,
    filter: path => !basename(path).startsWith("."),
  });
}
