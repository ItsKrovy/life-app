import { coordinatorEnabled, documentsConfigured, readCoordinatedHead, RevisionConflict } from "@/lib/coordinator-client";
import { loadDocument, modifyDocument, type StoredDocument } from "@/lib/db/storage";
import { ProtocolError } from "@/lib/storage-protocol";
import { goldHeadReport, normalizeGoldHeads, validTotal } from "./gold-heads";
import { emptyPlanner, normalizePlanner } from "./types";

const path = "gaming/data.json";

function planner(payload: unknown) {
  if (payload == null) return emptyPlanner();
  const data = typeof payload === "object" && "data" in payload ? payload.data : payload;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid gaming document");
  return data;
}

export async function loadGoldHeads() {
  const row = coordinatorEnabled() ? await readCoordinatedHead(path) : await loadDocument(path);
  return goldHeadReport(normalizePlanner(planner(row?.deleted ? null : row?.payload)));
}

type Change = { operationId: string; expectedId: string | null; total: number | null };

export function updateGoldHeads(row: StoredDocument | null, change: Change, now = Date.now()) {
  const data = planner(row?.payload);
  const entries = normalizeGoldHeads("goldHeads" in data ? data.goldHeads : undefined);
  const existing = entries.find(entry => entry.id === change.operationId);
  if (existing && existing.total === change.total) return { save: null, value: null };
  if (existing || (entries[0]?.id ?? null) !== change.expectedId || (change.total === null && !entries.length))
    throw new ProtocolError(409, "Нөөц өөрчлөгдсөн байна. Шинэчилж шалгаад дахин оролдоно уу.");
  const updatedAt = new Date(Math.max(now, (row?.updatedAt.getTime() ?? 0) + 1, (entries[0]?.recordedAt ?? 0) + 1));
  const goldHeads = change.total === null ? entries.slice(1)
    : [{ id: change.operationId, total: change.total, recordedAt: updatedAt.getTime() }, ...entries];
  const payload = { updatedAt: updatedAt.toISOString(), data: { ...data, updatedAt: updatedAt.toISOString(), goldHeads } };
  return { save: { payload, updatedAt }, value: null };
}

export async function handleGoldHeads(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  if (request.headers.has("origin")) return reply({ ok: false }, 401);
  if (!documentsConfigured()) return reply({ ok: false }, 503);
  try {
    const raw = await request.text();
    if (raw.length > 2048) return reply({ ok: false }, 413);
    const change: Change = JSON.parse(raw);
    if (!change || typeof change.operationId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(change.operationId) ||
        !(change.expectedId === null || (typeof change.expectedId === "string" && change.expectedId.length > 0)) ||
        !(validTotal(change.total) || (change.total === null && change.expectedId !== null))) return reply({ ok: false }, 400);
    await modifyDocument(path, row => updateGoldHeads(row, change), "ui", change.operationId);
    return reply({ ok: true, operationId: change.operationId });
  } catch (error) {
    if (error instanceof SyntaxError) return reply({ ok: false }, 400);
    if (error instanceof ProtocolError || error instanceof RevisionConflict) return reply({ ok: false }, 409);
    return reply({ ok: false }, 503);
  }
}
