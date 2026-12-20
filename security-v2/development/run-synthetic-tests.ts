import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { rejectInheritedCredentials } from "./isolation.ts";
import { mirrorDependencies, mirrorSource, sandboxCommand, sandboxWork } from "./sandbox.ts";

rejectInheritedCredentials(process.env);
const directory = process.argv[2] ?? ".";
if (![".", "staging", "production", "interop"].includes(directory) || process.argv.length > 3) {
  throw new Error("Unknown synthetic test suite");
}
const files = (await readdir(directory)).filter(name => name.endsWith(".test.ts")).map(name => join(directory, name));
if (!files.length) throw new Error("Synthetic test suite has no files");
const probe = "rust/target/release/life-security-pake-probe";
const mirror = await mkdtemp(join(tmpdir(), "life-isolated-tests-"));
const lab = join(mirror, "security-v2");
try {
  const topLevel = (await readdir(".")).filter(name => /^(?!\.)(?:[^/]+\.(?:ts|sql)|package\.json)$/u.test(name));
  await Promise.all([
    mirrorSource(".", lab, [...topLevel, "shadow-paths.json", "empty-spend.json", "authority", "production", "staging", "interop", ...(directory === "interop" ? [probe] : [])]),
    mirrorDependencies(".", lab),
  ]);
  const [binary, args] = sandboxCommand(mirror, ["--test", ...files], {
    directory: join(sandboxWork, "security-v2"),
    browserCache: directory === "." ? undefined : join(homedir(), ".cache", "ms-playwright"),
  });
  const result = spawnSync(binary, args, { env: {}, stdio: ["ignore", "inherit", "inherit"] });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(mirror, { recursive: true, force: true });
}
