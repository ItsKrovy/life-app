/** Durable commands are authoritative; Pusher carries only document invalidations. */
export const DESKTOP_PATH = "desktop/data.json";
export const COMMAND_TTL_MS = 60_000;
export type CommandStatus = "pending" | "countdown" | "executing" | "accepted" | "failed" | "canceled" | "expired";
export type ShutdownCommand = {
  id: string; requestedAt: number; expiresAt: number; status: CommandStatus;
  claimedAt?: number; updatedAt: number; message?: string;
};
export type DesktopDevice = {
  id: string; name: string; tokenHash: string; enabled: boolean; registeredAt: number;
  commands: ShutdownCommand[];
};
export type DesktopData = { devices: DesktopDevice[] };
export class DesktopError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const idPattern = /^[a-zA-Z0-9_-]{16,100}$/;
export function requireId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new DesktopError("Invalid device or command ID.");
  return value;
}
export function deviceFor(data: DesktopData, id: unknown) {
  const device = data.devices.find(d => d.id === requireId(id));
  if (!device) throw new DesktopError("PC not registered. Enable remote shutdown in Desktop settings.", 404);
  return device;
}
export function active(command: ShutdownCommand) { return ["pending", "countdown"].includes(command.status); }
export function expireCommands(data: DesktopData, now: number) {
  for (const device of data.devices) for (const command of device.commands) {
    if (active(command) && command.expiresAt <= now) {
      command.status = "expired"; command.updatedAt = now;
    }
  }
}
export function requestShutdown(device: DesktopDevice, id: unknown, requestedAt: unknown, now: number) {
  requireId(id);
  const existing = device.commands.find(c => c.id === id);
  if (existing) return existing; // Lost acknowledgments must never create another countdown.
  if (!device.enabled) throw new DesktopError("Remote shutdown is disabled on this PC.", 409);
  if (typeof requestedAt !== "number" || !Number.isSafeInteger(requestedAt) || requestedAt > now + 5_000 || now - requestedAt >= COMMAND_TTL_MS)
    throw new DesktopError("Request expired. Refresh and confirm a new shutdown.", 409);
  if (device.commands.some(c => active(c) || c.status === "executing" && now - c.updatedAt < COMMAND_TTL_MS))
    throw new DesktopError("This PC already has a shutdown request.", 409);
  const command: ShutdownCommand = { id: id as string, requestedAt, expiresAt: Math.min(now, requestedAt) + COMMAND_TTL_MS, status: "pending", updatedAt: now };
  // Keep recent IDs longer than their validity; old requests can never become new work.
  device.commands = device.commands.filter(c => now - c.requestedAt < 86_400_000).slice(-49);
  device.commands.push(command);
  return command;
}
export function transition(device: DesktopDevice, id: unknown, action: string, now: number, message?: string) {
  const command = device.commands.find(c => c.id === requireId(id));
  if (!command) throw new DesktopError("Shutdown request not found.", 404);
  const previous = command.status;
  let execute = false;
  if (action === "cancel" && active(command)) command.status = "canceled";
  if (action === "claim" && command.status === "pending" && device.enabled && command.expiresAt > now + 30_000) {
    command.status = "countdown"; command.claimedAt = now;
  }
  // Only the first successful transition grants permission. A lost response fails closed.
  if (action === "begin" && command.status === "countdown" && device.enabled && command.expiresAt > now && now >= (command.claimedAt ?? now) + 29_000) {
    command.status = "executing"; execute = true;
  }
  if ((action === "accepted" || action === "failed") && command.status === "executing") command.status = action;
  if (action === "failed" && active(command)) command.status = "failed";
  if (command.status !== previous) {
    command.updatedAt = now;
    if (message) command.message = message.slice(0, 200);
  }
  return { command, execute };
}
export function publicDevices(data: DesktopData) {
  return data.devices.map(({ tokenHash: _tokenHash, ...device }) => device);
}
