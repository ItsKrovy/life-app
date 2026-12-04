import { createFileRoute } from "@tanstack/react-router";
import { proxySecurityV2 } from "@/lib/auth-v2-proxy.server";

export const Route = createFileRoute("/api/security-v2/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => proxySecurityV2(request, params._splat ?? ""),
      POST: ({ request, params }) => proxySecurityV2(request, params._splat ?? ""),
    },
  },
});
