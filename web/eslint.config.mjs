import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores([
    "dist/**",
    ".output/**",
    ".nitro/**",
    "src/routeTree.gen.ts",
    "node_modules/**",
  ]),
]);
