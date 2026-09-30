import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function collect(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory()
      ? collect(path)
      : path.endsWith(".test.ts")
        ? [path]
        : [];
  });
}
const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", ...collect("src")],
  { stdio: "inherit" },
);
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
