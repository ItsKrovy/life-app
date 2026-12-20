import { proxySecurityV2 } from "./auth-v2-proxy.server";
import { downloadDesktopRelease, notifyRelease } from "./desktop-releases/http";
import { documentChannel, PRIVATE_DOCUMENT_CHANNEL, pusherCluster } from "./pusher";
import { authorizeRealtime } from "./realtime-auth.server";
import { handleShadow } from "./shadow.server";
import { handleVaultImport } from "./vault-import.server";
import { syntheticEnvironment } from "./synthetic-environment.server";

export async function handleEncryptedHub(request: Request, importing = false) {
  const { pathname } = new URL(request.url);
  const { method } = request;
  const headers = { "Cache-Control": "no-store" };
  const blocked = () => Response.json({ error: "encrypted_only" }, { status: 404, headers });
  const sandbox = syntheticEnvironment();
  if (importing && sandbox) throw new Error("Import requires the ordinary coordinator");
  if (sandbox && !sandbox.privateOnly) throw new Error("Invalid workspace profile");
  if (method === "GET" && pathname === "/api" && sandbox)
    return Response.json({ ok: true, syntheticId: sandbox.id }, { headers });
  if (method === "GET" && (pathname === "/" || pathname === "/login"))
    return new Response(null, { status: 303, headers: { ...headers, Location: "/api/security-v2/portal" } });
  if (method === "POST" && pathname === "/api/realtime/authorize") return authorizeRealtime(request);
  // Dispatch only the two release handlers. Never fall through to the ordinary router.
  if (!sandbox && !importing) {
    if (method === "POST" && pathname === "/api/releases/notify") return notifyRelease(request);
    if (method === "GET" && pathname === "/api/releases/download") return downloadDesktopRelease();
  }
  const prefix = "/api/security-v2/";
  if (!pathname.startsWith(prefix) || (method !== "GET" && method !== "POST")) return blocked();
  const action = pathname.slice(prefix.length);
  if (action === "vault-import" || action === "vault-import/commit")
    return importing && method === "POST" ? handleVaultImport(request, action === "vault-import/commit") : blocked();
  if (action === "shadow" || action === "shadow-sms" || action === "vault-state") {
    if (importing && action === "shadow" && method === "POST")
      return Response.json({ error: "import_required" }, { status: 409, headers });
    const response = await handleShadow(request, action);
    if (importing && action === "shadow" && response.ok) response.headers.set("X-Life-Vault-Import", "required");
    return response;
  }
  if (action === "shadow-source" || action === "machine/issue") return blocked();
  const response = await proxySecurityV2(request, action);
  if (response.ok && action === "status") {
    const status = await response.clone().json();
    if (status.encryptedOnly !== true || status.vaultEnabled !== true)
      return Response.json({ error: "authority_unavailable" }, { status: 503, headers });
    if (importing) return Response.json({ ...status, importing: true }, { headers: response.headers });
  }
  if (response.ok && action === "portal" && documentChannel() === PRIVATE_DOCUMENT_CHANNEL) {
    const cluster = pusherCluster();
    const policy = response.headers.get("Content-Security-Policy");
    if (policy && /^[a-z0-9-]{1,32}$/u.test(cluster)) {
      response.headers.set("Content-Security-Policy",
        policy.replace("connect-src 'self';", `connect-src 'self' wss://ws-${cluster}.pusher.com;`));
    }
  }
  return response;
}
