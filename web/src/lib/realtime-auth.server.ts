import { authorizeRealtimePrincipal, sameV2WebOrigin } from "./auth-v2.server";
import { readLimitedBody } from "./auth-v2-proxy.server";
import { documentChannel, PRIVATE_DOCUMENT_CHANNEL, realtimeDeviceChannel, signDocumentSubscription, signRealtimeUser } from "./pusher";

const policy = {
  channel: documentChannel,
  authorize: authorizeRealtimePrincipal,
  sameOrigin: sameV2WebOrigin,
  sign: signDocumentSubscription,
  signUser: signRealtimeUser,
};

export async function authorizeRealtime(request: Request, dependencies = policy) {
  const reply = (status: number, value: object) =>
    Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
  if (dependencies.channel() !== PRIVATE_DOCUMENT_CHANNEL) return reply(404, { error: "not_found" });
  const origin = request.headers.get("origin");
  if (origin !== null && !dependencies.sameOrigin(request)) {
    return reply(403, { error: "same_origin_required" });
  }

  const access = await dependencies.authorize(request, origin !== null);
  if (access === "denied") return reply(401, { error: "unauthorized" });
  if (access === "unavailable") return reply(503, { error: "authorization_unavailable" });

  let body: Record<string, unknown>;
  try {
    const input = await readLimitedBody(request, 256);
    if (input.status) return reply(input.status, { error: "invalid_request" });
    body = JSON.parse(new TextDecoder().decode(input.body));
  } catch {
    return reply(400, { error: "invalid_request" });
  }
  const signingIn = body?.channel_name === undefined;
  const channel = realtimeDeviceChannel(access);
  if (!body || typeof body !== "object" || (!signingIn && body.channel_name !== channel) ||
      typeof body.socket_id !== "string" || !/^\d{1,20}\.\d{1,20}$/u.test(body.socket_id)) {
    return reply(403, { error: "invalid_subscription" });
  }
  try {
    const signed = signingIn ? dependencies.signUser(body.socket_id, access) : dependencies.sign(body.socket_id, channel);
    return signed ? reply(200, signed) : reply(503, { error: "realtime_unavailable" });
  } catch {
    return reply(503, { error: "realtime_unavailable" });
  }
}
