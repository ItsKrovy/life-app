import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" },
    miniflare: { bindings: { STORAGE_NAMESPACE: "test", REPLICA_NAMESPACE: "test",
      REPLICA_URL: "https://replica.test/api/storage", BOOTSTRAP_PROVIDER: "blob", STORAGE_MODE: "bootstrap",
      COORDINATOR_SECRET: "test-coordinator-secret-32-characters", REPLICA_SECRET: "test-replica-secret-32-characters" } } })],
  test: { include: ["test/**/*.test.ts"] },
});
