import { appendShadow, deliverShadows, parseWorkspaceShadow } from "../../../security-v2/shadow-store.ts";
import { privateWorkspace, shadowPaths } from "../../../security-v2/shadow.ts";
import { readAuthCookie, sameV2WebOrigin, V2_ACCESS_COOKIE, verifyV2Access } from "./auth-v2.server";
import { readLimitedBody } from "./auth-v2-proxy.server";
import { canBeUninitialized, coordinatorEnabled, coordinatorRequest, readCoordinatedHead } from "./coordinator-client";
import { vaultDatabase } from "./encrypted-mode.server";
import { documentChannel, PRIVATE_DOCUMENT_CHANNEL, publishShadowChange } from "./pusher";
import { DOCUMENT_PATHS, hash, validReplica } from "./storage-protocol";
import { syntheticEnvironment } from "./synthetic-environment.server";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const fail = (status: number, error: string) => Response.json({ error }, { status, headers });

// This is the existing readable source. Only a recently authenticated owner can
// request it, and only before the first private revision. No fallback to a replica.
async function source() {
  if (DOCUMENT_PATHS.size !== shadowPaths.length || shadowPaths.some(path => !DOCUMENT_PATHS.has(path)))
    throw new Error("Unexpected document inventory");
  const info = await coordinatorRequest<{ ok: boolean; namespace: string; mode: string }>("/health");
  if (!info.ok || info.mode !== "live" || !info.namespace || info.namespace !== process.env.LIFE_VAULT_SOURCE_NAMESPACE)
    throw new Error("Unexpected source");
  const rows: [string, string | null][] = [];
  const versions: unknown[] = [];
  for (let i = 0; i < shadowPaths.length; i += 5) {
    const paths = shadowPaths.slice(i, i + 5);
    const heads = await Promise.all(paths.map(readCoordinatedHead));
    for (const [index, head] of heads.entries()) {
      const path = paths[index];
      if (!head) {
        if (!canBeUninitialized(path)) throw new Error("Missing original document");
        rows.push([path, null]);
        versions.push([path, null]);
        continue;
      }
      if (head.pathname !== path || !head.generation || !Number.isSafeInteger(head.revision) || head.revision < 1 ||
          typeof head.deleted !== "boolean" || head.deleted !== (head.payload === null) ||
          !await validReplica(head, head)) throw new Error("Invalid original document");
      rows.push([path, head.deleted ? null : JSON.stringify(head.payload)]);
      versions.push([path, head.generation, head.revision, head.operationId, head.hash]);
    }
  }
  if (!rows.some(([path, text]) => path === "spend/data.json" && text)) throw new Error("Missing spending history");
  return { rows, stamp: await hash([info.namespace, versions]) };
}

async function recentOwner(access: string, accountId: string) {
  const response = await fetch(process.env.LIFE_AUTH_V2_ISSUER_ORIGIN + "/api/web/vault/import", {
    headers: { Cookie: V2_ACCESS_COOKIE + "=" + access }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  return response.ok && (await response.json()).accountId === accountId;
}

export async function handleVaultImport(request: Request, commit: boolean) {
  if (process.env.LIFE_FINANCIAL_MODE !== "import-v1" || syntheticEnvironment() || !coordinatorEnabled() ||
      request.method !== "POST" || request.headers.has("authorization") || !sameV2WebOrigin(request))
    return fail(403, "import_unavailable");
  const access = readAuthCookie(request, V2_ACCESS_COOKIE);
  if (!access || await verifyV2Access(access, "web") !== "allowed") return fail(401, "authentication_failed");
  const sql = await vaultDatabase();
  let acquired: string | undefined;
  try {
    const input = await readLimitedBody(request, commit ? 4_400_000 : 256);
    if (input.status) return fail(input.status, "invalid_request");
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.body));
    if (typeof data?.accountId !== "string" || !await recentOwner(access, data.accountId))
      return fail(403, "reauthentication_required");
    const lease = commit ? data.lease : crypto.randomUUID();
    if (typeof lease !== "string" || !/^[a-f0-9-]{36}$/u.test(lease)) return fail(400, "invalid_request");
    if (!commit) {
      const [row] = await sql`update life_vault_import_v1 set lease = ${lease}::uuid,
        expires_at = clock_timestamp() + interval '3 minutes'
        where singleton and (expires_at is null or expires_at <= clock_timestamp())
          and not exists (select 1 from life_shadow_v1) returning singleton`;
      if (!row) return fail(409, "import_busy");
      acquired = lease;
    } else {
      const [row] = await sql`select singleton from life_vault_import_v1 where singleton
        and lease = ${lease}::uuid and expires_at > clock_timestamp() and not exists (select 1 from life_shadow_v1)`;
      if (!row) return fail(409, "import_stale");
      acquired = lease;
    }
    const { rows, stamp } = await source();
    if (!await recentOwner(access, data.accountId)) return fail(403, "reauthentication_required");
    if (!commit) {
      // Leave room for the Base64 envelopes and Vercel's request body ceiling.
      if (Buffer.byteLength(JSON.stringify(rows)) > 3_200_000) return fail(413, "shadow_too_large");
      const [held] = await sql`select singleton from life_vault_import_v1 where singleton
        and lease = ${lease}::uuid and expires_at > clock_timestamp() and not exists (select 1 from life_shadow_v1)`;
      if (!held) return fail(409, "import_stale");
      const response = Response.json({ rows, stamp, lease }, { headers });
      acquired = undefined;
      return response;
    }
    if (stamp !== data.stamp) return fail(409, "import_stale");
    const entry = parseWorkspaceShadow(data.envelope);
    if (entry.recordId !== privateWorkspace.recordId || entry.revision !== 1) return fail(409, "invalid_shadow");
    const receipt = await appendShadow(sql, entry, true, lease);
    if (!receipt) return fail(409, "import_stale");
    if (documentChannel() === PRIVATE_DOCUMENT_CHANNEL)
      await deliverShadows(sql, publishShadowChange, 1).catch(() => {});
    return Response.json(receipt, { headers });
  } catch {
    return fail(503, "import_unavailable");
  } finally {
    if (acquired) await sql`update life_vault_import_v1 set lease = null, expires_at = null
      where singleton and lease = ${acquired}::uuid`.catch(() => {});
  }
}
