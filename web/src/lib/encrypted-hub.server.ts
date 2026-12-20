import { workspacePage } from "../private/page";
import { readAuthCookie, V2_ACCESS_COOKIE } from "./auth-v2.server";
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
  // A cookie only selects the landing page. It never grants access to data.
  const landing = pathname === "/" || pathname === "/workspace" || /^\/(?:finance|spend|savings|loans|subscriptions|status|electricity|movies|notes|gaming|fasting|ai|life-inbox)(?:\/[-a-z0-9]+)*\/?$/u.test(pathname);
  if (!importing && method === "GET" && landing &&
      /^[A-Za-z0-9_-]{43}$/u.test(readAuthCookie(request, V2_ACCESS_COOKIE) ?? "")) {
    const cluster = pusherCluster();
    const socket = documentChannel() === PRIVATE_DOCUMENT_CHANNEL && /^[a-z0-9-]{1,32}$/u.test(cluster)
      ? ` wss://ws-${cluster}.pusher.com` : "";
    return new Response(workspacePage, { headers: { ...headers,
      "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'${socket}; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    } });
  }
  if (method === "GET" && (landing || pathname === "/login"))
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
  if (!importing && response.ok && action === "portal") {
    // Leave the issuer's own navigation and sign-in logic untouched.
    const html = (await response.text()).replace('<a id="open-app"',
      '<a class="primary" href="/workspace">Life-ийг нээх</a><a id="open-app"');
    return new Response(html, { headers: response.headers });
  }
  return response;
}
