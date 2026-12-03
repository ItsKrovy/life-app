import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { authMiddleware } from "@/lib/auth-middleware";
import { readQuickCommandCatalog } from "./engine.server";

export const getQuickCommandCatalog = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    setResponseHeader("Cache-Control", "private, no-store");
    try { return await readQuickCommandCatalog(); }
    catch { throw new Error("Товч командын лавлах түр боломжгүй байна."); }
  });
