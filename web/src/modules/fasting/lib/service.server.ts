import {
  coordinatorEnabled,
  commitCoordinated,
  coordinatorRequest,
  readCoordinated,
  readCoordinatedHead,
  RevisionConflict,
} from "@/lib/coordinator-client";
import {
  hash,
  matches,
  type Receipt,
  type Snapshot,
  type Version,
} from "@/lib/storage-protocol";
import {
  FASTING_PATH,
  applyFastingAction,
  emptyFasting,
  normalizeFasting,
  activeSession,
  type FastingAction,
} from "./types";
import { catalogVersion } from "./content";
const unpack = (s: Snapshot) =>
  s.deleted
    ? emptyFasting()
    : normalizeFasting((s.payload as { data?: unknown })?.data);
export async function readFasting() {
  if (!coordinatorEnabled())
    throw new Error("Мацгийн бүртгэл ашиглахын тулд хадгалалтын зохицуулагчийг шинэчилнэ үү.");
  const snapshot = await readCoordinated(FASTING_PATH);
  return {
    data: unpack(snapshot),
    version: { generation: snapshot.generation, revision: snapshot.revision },
    serverTime: new Date().toISOString(),
    catalogVersion,
  };
}
export async function fastingSnapshot() {
  // Optional for old backends: the module read shows an actionable update state.
  try {
    if (!coordinatorEnabled()) return null;
    const head = await readCoordinatedHead(FASTING_PATH);
    const data = head ? unpack(head) : emptyFasting();
    const latest = data.sessions
      .filter((s) => !s.deletedAt && s.endedAt)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    return {
      version: head ? { generation: head.generation, revision: head.revision } : null,
      serverTime: new Date().toISOString(),
      catalogVersion,
      active: activeSession(data) ? compact(activeSession(data)!) : null,
      latest: latest ? compact(latest) : null,
      settings: data.settings,
      futureReminder: data.futureReminder,
    };
  } catch {
    return null;
  }
}
function compact(s: ReturnType<typeof activeSession> & {}) {
  const {
    id,
    startedAt,
    endedAt,
    plannedDurationSeconds,
    remindersMuted,
    startTimeZone,
  } = s;
  return {
    id,
    startedAt,
    endedAt,
    plannedDurationSeconds,
    remindersMuted,
    startTimeZone,
  };
}
type NativeMutation = {
  action: string;
  operationId: string;
  at: string;
  expected: Version;
  [key: string]: unknown;
};
export async function changeFasting(input: NativeMutation) {
  if (!coordinatorEnabled())
    throw new Error("Бэлчээрийг идэвхжүүлэхийн тулд бэкендийг шинэчлээрэй.");
  if (
    !input ||
    !/^[a-zA-Z0-9_-]{16,100}$/.test(input.operationId) ||
    !Number.isFinite(Date.parse(input.at)) ||
    !input.expected ||
    typeof input.expected.generation !== "string" ||
    !Number.isInteger(input.expected.revision)
  )
    throw new Error("Хурдлын команд хүчингүй болсон.");
  const { operationId, at, expected, ...change } = input;
  const commandHash = await hash({ change, at, expected });
  const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
    `/receipt?pathname=${encodeURIComponent(FASTING_PATH)}&operationId=${encodeURIComponent(operationId)}`,
  );
  if (receipt) {
    if (
      (receipt.snapshot.payload as { commandHash?: string }).commandHash !==
      commandHash
    )
      throw new Error("Үйл ажиллагааны ID-г дахин ашигласан.");
    return readFasting(); // Acknowledges the command without rewinding later device edits.
  }
  const previous = await readCoordinated(FASTING_PATH);
  if (!matches(previous, expected)) throw new RevisionConflict();
  if (
    ![
      "start",
      "update",
      "end",
      "note",
      "check-in",
      "delete",
      "restore",
      "settings",
      "plan",
    ].includes(String(change.action))
  )
    throw new Error("дэмжлэггүй оройн үйл ажиллагаа.");
  const data = applyFastingAction(
    unpack(previous),
    change as FastingAction,
    at,
  );
  await commitCoordinated({
    pathname: FASTING_PATH,
    operationId,
    expected,
    payload: { updatedAt: data.updatedAt, data, commandHash },
    deleted: false,
    updatedAt: data.updatedAt,
    source: "ui",
  });
  return readFasting();
}
export async function handleFastingMobile(request: Request) {
  const reply = (body: unknown, status = 200) =>
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (request.headers.has("origin"))
    return reply({ ok: false, error: "Unauthorized." }, 401);
  try {
    const text = await request.text();
    if (text.length > 32000)
      return reply({ ok: false, error: "Request too large." }, 413);
    const input = JSON.parse(text);
    if (!input || typeof input !== "object")
      throw new Error("Хууль бус хүсэлт.");
    return reply({
      ok: true,
      ...(input.action === "read"
        ? await readFasting()
        : await changeFasting(input)),
    });
  } catch (error) {
    return reply(
      {
        ok: false,
        conflict: error instanceof RevisionConflict,
        error:
          error instanceof Error
            ? error.message
            : "Unable to save. Retry when connected.",
      },
      error instanceof RevisionConflict ? 409 : 400,
    );
  }
}
