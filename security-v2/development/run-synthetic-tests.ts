import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { namespaceCommand, rejectInheritedCredentials } from "./isolation.ts";

rejectInheritedCredentials(process.env);
const directory = process.argv[2] ?? ".";
if (![".", "staging", "production", "interop"].includes(directory) || process.argv.length > 3) {
  throw new Error("Unknown synthetic test suite");
}
const files = readdirSync(directory).filter(name => name.endsWith(".test.ts")).map(name => join(directory, name));
if (!files.length) throw new Error("Synthetic test suite has no files");
const [binary, args] = namespaceCommand(process.execPath, ["--test", ...files]);
const result = spawnSync(binary, args, {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: "Asia/Ulaanbaatar" },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
