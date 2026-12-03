import { ProtocolError } from "@/lib/storage-protocol";
import { executeQuickCommand, readQuickCommandCatalog } from "./engine.server";

const MAX_BODY_BYTES = 8192;
const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

async function readBody(request: Request): Promise<unknown> {
  const invalid = () => new ProtocolError(400, "Товч командын хүсэлт буруу байна.");
  if (!request.body) throw invalid();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > MAX_BODY_BYTES) throw new ProtocolError(413, "Товч командын хүсэлт хэт урт байна.");
      raw += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof ProtocolError) throw error;
    throw invalid();
  } finally {
    reader.releaseLock();
  }
}

/** The Kotlin route authenticates the mobile secret before dispatch here. */
export async function handleQuickCommandMobile(request: Request) {
  if (request.headers.has("origin")) return reply({ version: 1, ok: false, message: "Нэвтрэх шаардлагатай." }, 401);
  try {
    if (request.method === "GET") return reply(await readQuickCommandCatalog());
    const outcome = await executeQuickCommand(await readBody(request));
    return reply(outcome.reply, outcome.status);
  } catch (error) {
    if (error instanceof ProtocolError)
      return reply({ version: 1, ok: false, message: error.code }, error.status);
    return reply({ version: 1, ok: false, message: "Командын үр дүнг баталгаажуулж чадсангүй. Дахин оролдоно уу." }, 503);
  }
}
