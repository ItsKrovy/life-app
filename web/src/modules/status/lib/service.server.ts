import { commitCoordinated, coordinatorEnabled, documentsConfigured, readCoordinatedHead, RevisionConflict } from "@/lib/coordinator-client";
import { ProtocolError, validateCommit } from "@/lib/storage-protocol";
import { HEATER_PATH, unpackHeaterSchedule } from "./blob";
import { normalizeSchedule, type HeaterSchedule } from "./schedule";

function checkedSchedule(input: unknown, updatedAt: string): HeaterSchedule {
  if (!input || typeof input !== "object") throw new ProtocolError(400, "Enter a heater schedule.");
  const raw = input as Partial<HeaterSchedule>;
  const schedule = normalizeSchedule(input);
  if ((raw.mode !== "daily" && raw.mode !== "repeat") || typeof raw.enabled !== "boolean" ||
      !Array.isArray(raw.periods) || raw.periods.length !== schedule.periods.length ||
      (raw.mode === "repeat" && (!schedule.startsAt || raw.intervalMinutes !== schedule.intervalMinutes ||
        raw.onMinutes !== schedule.onMinutes))) {
    throw new ProtocolError(400, "Check the heater times and cycle duration.");
  }
  return { ...schedule, updatedAt };
}

export async function handleHeaterMobile(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!coordinatorEnabled() || !documentsConfigured())
    return reply({ ok: false, error: "The shared heater editor requires the storage coordinator." }, 503);
  try {
    const input = request.method === "POST" ? await readInput(request) : null;
    const snapshot = input ? await commitCoordinated(input) : await readCoordinatedHead(HEATER_PATH);
    return reply({
      ok: true,
      schedule: unpackHeaterSchedule(snapshot?.deleted ? null : snapshot?.payload),
      version: snapshot ? { generation: snapshot.generation, revision: snapshot.revision } : null,
    });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    if (error instanceof RevisionConflict) return reply({ ok: false, error: error.message }, 409);
    return reply({ ok: false, error: "Heater storage is unavailable. Retry when connected." }, 503);
  }
}

async function readInput(request: Request) {
  const raw = await request.text();
  if (raw.length > 16_384) throw new ProtocolError(413, "Heater schedule is too large.");
  let body;
  try { body = JSON.parse(raw); }
  catch { throw new ProtocolError(400, "Invalid heater schedule request."); }
  if (!body || typeof body.operationId !== "string" || typeof body.updatedAt !== "string")
    throw new ProtocolError(400, "Invalid heater schedule request.");
  const context = validateCommit({
    pathname: HEATER_PATH, expected: body.expected, operationId: body.operationId, updatedAt: body.updatedAt,
    payload: null, deleted: false, source: "ui",
  });
  const schedule = checkedSchedule(body.schedule, context.updatedAt);
  return { ...context, payload: { updatedAt: context.updatedAt, data: schedule } };
}
