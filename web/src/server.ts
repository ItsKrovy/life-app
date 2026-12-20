import start, { createServerEntry } from "@tanstack/react-start/server-entry";
import { encryptedOnly, transferState } from "./lib/encrypted-mode.server";
import { handleEncryptedHub } from "./lib/encrypted-hub.server";
import { syntheticEnvironment } from "./lib/synthetic-environment.server";

// The encrypted deployment never enters the ordinary router, including its
// server functions, scheduler, relay, reports and document-provider handlers.
export default createServerEntry({
  async fetch(request, ...options) {
    try {
      if (encryptedOnly()) {
        const migrating = process.env.LIFE_FINANCIAL_MODE === "import-v1";
        if (migrating && syntheticEnvironment()) throw new Error("Invalid transfer environment");
        const state = await transferState();
        const path = new URL(request.url).pathname;
        if (state === "sealed" || path.startsWith("/api/security-v2/"))
          return await handleEncryptedHub(request, state !== "sealed");
        if (state === "paused")
          return Response.json({ error: "vault_import_in_progress" }, { status: 503,
            headers: { "Cache-Control": "no-store", "Retry-After": "15" } });
      }
    } catch {
      return Response.json({ error: "vault_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    return start.fetch(request, ...options);
  },
});
