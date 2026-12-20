import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
await build({
  entryPoints: [path("../web/src/lib/private-snapshot.ts")],
  tsconfig: path("../web/tsconfig.json"),
  outfile: path("./generated/private-snapshot.js"),
  bundle: true,
  alias: { "date-fns": path("./node_modules/date-fns") },
  format: "iife",
  globalName: "LifeWorkspace",
  platform: "browser",
  target: "chrome100",
  minify: true,
  legalComments: "inline",
});
