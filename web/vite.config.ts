import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { validateSyntheticWeb } from "../security-v2/development/isolation.ts";

const pilot = validateSyntheticWeb(process.env);

export default defineConfig({
  ...(pilot ? { envDir: false as const } : {}),
  server: {
    port: 3000,
    ...(pilot ? {
      host: "127.0.0.1", strictPort: true,
      https: { cert: readFileSync(pilot.certificate), key: readFileSync(pilot.certificateKey) },
    } : {}),
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      srcDirectory: "src",
    }),
    viteReact(),
    nitro({ vercel: { functionRules: { "/api/reports/**": { maxDuration: 300 } } } }),
  ],
});
