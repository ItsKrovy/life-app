import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { readFasting } from "./service.server";
export const fetchFasting = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    try {
      return { ok: true as const, ...(await readFasting()) };
    } catch (error) {
      return {
        ok: false as const,
        error:
          error instanceof Error
            ? error.message
            : "Cannot load Fasting. Retry when connected.",
      };
    }
  });
