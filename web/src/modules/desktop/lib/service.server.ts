import { coordinatorEnabled, coordinatorRequest, commitCoordinated, RevisionConflict } from "@/lib/coordinator-client";
import { hash, type Snapshot } from "@/lib/storage-protocol";
import { secretsMatch } from "@/lib/secrets";
import { DESKTOP_PATH, DesktopError, deviceFor, expireCommands, publicDevices, requestShutdown, requireId, transition, type DesktopData } from "./commands";

type Input = { action?: unknown; deviceId?: unknown; commandId?: unknown; token?: unknown; name?: unknown; enabled?: unknown; requestedAt?: unknown; message?: unknown };
export async function desktopRequest(input: Input, token: string | null) {
  if (!coordinatorEnabled()) throw new DesktopError("Update the web backend and storage coordinator to enable remote shutdown.", 503);
  if (!input || typeof input !== "object" || typeof input.action !== "string") throw new DesktopError("Invalid request.");
  const action = input.action;
  if (!["read", "register", "sync", "shutdown", "cancel", "claim", "begin", "accepted", "failed"].includes(action)) throw new DesktopError("Unsupported desktop action.");
  for (let attempt = 0; attempt < 5; attempt++) {
    const { snapshot } = await coordinatorRequest<{ snapshot: Snapshot | null }>(`/document?pathname=${encodeURIComponent(DESKTOP_PATH)}`);
    // Registration creates the document. Even the very first read is side-effect free.
    const data: DesktopData = !snapshot || snapshot.deleted ? { devices: [] } : structuredClone((snapshot.payload as { data: DesktopData }).data);
    const before = JSON.stringify(data);
    const now = Date.now();
    expireCommands(data, now);
    let execute = false;
    let command;
    if (action === "register") {
      const id = requireId(input.deviceId);
      if (typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) throw new DesktopError("Invalid PC credential.");
      if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 80 || typeof input.enabled !== "boolean") throw new DesktopError("Enter a PC name (up to 80 characters).");
      const tokenHash = await hash(input.token);
      let device = data.devices.find(d => d.id === id);
      if (device && !secretsMatch(tokenHash, device.tokenHash)) throw new DesktopError("PC credential rejected.", 401);
      if (!device) {
        if (data.devices.length >= 20) throw new DesktopError("PC registration limit reached.", 409);
        device = { id, name: input.name.trim(), tokenHash, enabled: input.enabled, registeredAt: now, commands: [] };
        data.devices.push(device);
      }
      device.name = input.name.trim(); device.enabled = input.enabled;
      if (!device.enabled) for (const c of device.commands) if (["pending", "countdown"].includes(c.status)) { c.status = "canceled"; c.updatedAt = now; }
    } else if (action !== "read") {
      const device = deviceFor(data, input.deviceId);
      // Phones may request/cancel. Only the registered PC can claim, execute, or report.
      if (!["shutdown", "cancel"].includes(action)) {
        if (!token || !secretsMatch(await hash(token), device.tokenHash)) throw new DesktopError("PC credential rejected.", 401);
      }
      if (action === "shutdown") command = requestShutdown(device, input.commandId, input.requestedAt, now);
      else if (action !== "sync") ({ command, execute } = transition(device, input.commandId, action, now, typeof input.message === "string" ? input.message : undefined));
    }
    if (!["read", "sync"].includes(action) && JSON.stringify(data) !== before) {
      try {
        await commitCoordinated({ pathname: DESKTOP_PATH, expected: snapshot ? { generation: snapshot.generation, revision: snapshot.revision } : null, operationId: crypto.randomUUID(), updatedAt: new Date(now).toISOString(), payload: { data }, deleted: false, source: "system" });
      } catch (error) {
        if (error instanceof RevisionConflict) continue;
        throw error;
      }
    }
    const devices = publicDevices(data);
    return { ok: true, devices: action === "read" || action === "shutdown" || action === "cancel" ? devices : devices.filter(d => d.id === input.deviceId), command, execute, serverTime: now };
  }
  throw new DesktopError("Another device changed the request. Refresh and retry.", 409);
}
export async function handleDesktopMobile(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  try {
    const raw = await request.text();
    if (raw.length > 8_192) throw new DesktopError("Request too large.", 413);
    return reply(await desktopRequest(JSON.parse(raw), request.headers.get("x-desktop-token")));
  } catch (error) {
    return reply({ ok: false, error: error instanceof DesktopError ? error.message : "Remote control unavailable. Update the backend and coordinator, then retry." }, error instanceof DesktopError ? error.status : 503);
  }
}
