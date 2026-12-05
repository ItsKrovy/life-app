import { authPilotEnabled, authorizeDevice, authorizeWebRequest, sameV2WebOrigin } from "./auth-v2.server";
import { readLimitedBody } from "./auth-v2-proxy.server";
import { documentChannel, PRIVATE_DOCUMENT_CHANNEL, signDocumentSubscription } from "./pusher";

const policy = {
  channel: documentChannel,
  web: (request: Request) => authorizeWebRequest(request, { requireProtection: true }),
  device: (request: Request) => authorizeDevice(request),
  sign: signDocumentSubscription,
};

export async function authorizeRealtime(request: Request, dependencies = policy) {
  const reply = (status: number, value: object) =>
    Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
  if (dependencies.channel() !== PRIVATE_DOCUMENT_CHANNEL) return reply(404, { error: "not_found" });
  const origin = request.headers.get("origin");
  if (origin !== null && !(authPilotEnabled() ? sameV2WebOrigin(request) : origin === new URL(request.url).origin)) {
    return reply(403, { error: "same_origin_required" });
  }

  const access = await (origin === null ? dependencies.device(request) : dependencies.web(request));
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
  if (!body || typeof body !== "object" || body.channel_name !== PRIVATE_DOCUMENT_CHANNEL ||
      typeof body.socket_id !== "string" || !/^\d{1,20}\.\d{1,20}$/u.test(body.socket_id)) {
    return reply(403, { error: "invalid_subscription" });
  }
  try {
    const signed = dependencies.sign(body.socket_id);
    return signed ? reply(200, signed) : reply(503, { error: "realtime_unavailable" });
  } catch {
    return reply(503, { error: "realtime_unavailable" });
  }
}
