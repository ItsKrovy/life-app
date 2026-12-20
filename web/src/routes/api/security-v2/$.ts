import { handleShadow } from "@/lib/shadow.server";
import { createFileRoute } from "@tanstack/react-router";
import { proxySecurityV2 } from "@/lib/auth-v2-proxy.server";

function dispatch(request: Request, action = "") {
  return action === "shadow" || action === "shadow-source" || action === "shadow-sms" || action === "vault-state"
    ? handleShadow(request, action)
    : proxySecurityV2(request, action);
}

export const Route = createFileRoute("/api/security-v2/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => dispatch(request, params._splat),
      POST: ({ request, params }) => dispatch(request, params._splat),
    },
  },
});
