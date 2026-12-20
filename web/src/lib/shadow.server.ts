/// <reference lib="es2024.string" />
import { appendShadow, appendSms, deliverShadows, parseSmsShadow, parseWorkspaceShadow } from "../../../security-v2/shadow-store.ts";
import { shadowPaths, maxShadowBytes } from "../../../security-v2/shadow.ts";
import { authorizeDevice, readAuthCookie, sameV2WebOrigin, V2_ACCESS_COOKIE, verifyV2Access } from "./auth-v2.server";
import { readLimitedBody } from "./auth-v2-proxy.server";
import { ensureSchema, getSql } from "./db/client";
import { publishShadowChange } from "./pusher";
import { DOCUMENT_PATHS } from "./storage-protocol";
import { syntheticEnvironment } from "./synthetic-environment.server";

const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

export async function handleShadow(request: Request, action: "shadow" | "shadow-source" | "shadow-sms") {
  try {
    const sandbox = syntheticEnvironment();
    if (!sandbox) return reply({ error: "not_found" }, 404);
    const url = new URL(request.url);
    const write = request.method === "POST";
    const native = request.headers.has("authorization");
    if (write && !native && !sameV2WebOrigin(request)) return reply({ error: "same_origin_required" }, 403);
    const access = readAuthCookie(request, V2_ACCESS_COOKIE);
    const auth = native ? await authorizeDevice(request) : access ? await verifyV2Access(access, "web") : "denied";
    if (auth !== "allowed") return reply({ error: "authentication_failed" }, auth === "denied" ? 401 : 503);
    const sms = action === "shadow-sms";
    if (sms && write) {
      if (!native) return reply({ error: "android_required" }, 403);
      // Native access is shared by three clients. Check the actual Android
      // session at the isolated issuer before accepting a device receipt.
      const me = await fetch("https://localhost:8790/api/android/me", {
        headers: { Authorization: request.headers.get("authorization")! },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      if (!me.ok || (await me.json()).platform !== "android") return reply({ error: "android_required" }, 403);
    }
    await ensureSchema();
    const sql = getSql();
    if (action === "shadow-source") {
      if (write) return reply({ error: "read_only" }, 405);
      if (DOCUMENT_PATHS.size !== shadowPaths.length || shadowPaths.some(path => !DOCUMENT_PATHS.has(path)))
        return reply({ error: "inventory_changed" }, 409);
      // One query gives a consistent source snapshot, including explicit absences.
      const rows = await sql`select pathname, payload::text as raw from documents`;
      if (rows.some(row => !DOCUMENT_PATHS.has(row.pathname))) return reply({ error: "inventory_changed" }, 409);
      const byPath = new Map(rows.map(row => [row.pathname, row.raw]));
      const body = JSON.stringify(shadowPaths.map(path => [path, byPath.get(path) ?? null]));
      if (Buffer.byteLength(body) > maxShadowBytes) return reply({ error: "shadow_too_large" }, 413);
      return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff" } });
    }
    let response: Response;
    if (sms && !write) {
      const after = url.searchParams.get("after") ?? "0";
      if (!/^(0|[1-9]\d{0,9})$/u.test(after) || Number(after) > 2_147_483_647)
        return reply({ error: "invalid_cursor" }, 400);
      const rows = await sql`select sequence, envelope from life_shadow_sms_v1
        where sequence > ${Number(after)} order by sequence limit 17`;
      response = reply({ records: rows.slice(0, 16).map(row => row.envelope), next: rows[16] ? rows[15].sequence : null });
    } else if (!write) {
      const revision = url.searchParams.get("revision");
      if (revision !== null && (!/^[1-9]\d{0,9}$/u.test(revision) || Number(revision) > 2_147_483_647))
        return reply({ error: "invalid_revision" }, 400);
      const [row] = revision === null
        ? await sql`select envelope from life_shadow_v1 order by revision desc limit 1`
        : await sql`select envelope from life_shadow_v1 where revision = ${Number(revision)}`;
      response = reply({ head: row?.envelope ?? null });
    } else {
      const input = await readLimitedBody(request, sms ? 90_000 : 6 * 1024 * 1024);
      if (input.status) return reply({ error: "invalid_request" }, input.status);
      let shadow;
      try { shadow = (sms ? parseSmsShadow : parseWorkspaceShadow)(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.body))); }
      catch { return reply({ error: "invalid_shadow" }, 400); }
      const receipt = await (sms ? appendSms : appendShadow)(sql, shadow, !!sandbox.realtime);
      if (!receipt) return reply({ error: "shadow_conflict" }, 409);
      response = reply(receipt);
    }
    if (sandbox.realtime) void deliverShadows(sql, publishShadowChange).catch(() => {});
    return response;
  } catch {
    return reply({ error: "shadow_unavailable" }, 503);
  }
}
