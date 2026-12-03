import { ProtocolError } from "@/lib/storage-protocol";
import { readLifeInbox } from "./inbox.server";
import { applyLifeInboxMutation, inboxError } from "./mutations.server";
import { parseInboxMutation } from "./validation.server";

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new ProtocolError(400, "Life Inbox хүсэлт хоосон байна.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4_096) {
      await reader.cancel();
      throw new ProtocolError(413, "Life Inbox хүсэлт хэт урт байна.");
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ProtocolError(400, "Life Inbox хүсэлт буруу байна."); }
}

/** Called after the shared mobile secret check in /api/kotlin. */
export async function handleLifeInboxMobile(request: Request) {
  if (request.headers.has("origin")) return json({ version: 1, ok: false, message: "Unauthorized" }, 401);
  try {
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      return json(await readLifeInbox({
        messageModule: params.get("messageModule") ?? undefined,
        severity: params.get("severity") ?? undefined,
        cursor: params.get("cursor") ?? undefined,
      }));
    }
    if (request.method === "POST") {
      const { reply, status } = await applyLifeInboxMutation(parseInboxMutation(await readBody(request)), "android-inbox");
      return json(reply, status);
    }
    return json({ version: 1, ok: false, message: "Method not allowed" }, 405);
  } catch (error) {
    const { reply, status } = inboxError(error);
    return json(reply, status);
  }
}
