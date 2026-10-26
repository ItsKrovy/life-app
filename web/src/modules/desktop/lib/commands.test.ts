import { test } from "node:test";
import assert from "node:assert/strict";
import { requestShutdown, transition, expireCommands, type DesktopDevice } from "./commands";
const pc = (): DesktopDevice => ({ id:"pc-1234567890123456", tokenHash:"hash", name:"PC", enabled:true, registeredAt:0, commands:[] });
const id = "cmd-1234567890123456";
test("shutdown requires opt-in and a fresh request, including future clock rejection", () => {
  const device = pc(); device.enabled = false;
  assert.throws(() => requestShutdown(device, id, 1_000, 1_000), /disabled/);
  device.enabled = true;
  assert.throws(() => requestShutdown(device, id, 0, 60_000), /expired/);
  assert.throws(() => requestShutdown(device, id, 10_000, 0), /expired/);
});
test("lost acknowledgments preserve ID, timestamps, and one active command", () => {
  const device = pc();
  const original = requestShutdown(device, id, 1_000, 1_000);
  assert.equal(requestShutdown(device, id, 1_000, 2_000), original);
  assert.equal(device.commands.length, 1);
  assert.throws(() => requestShutdown(device, "cmd-2234567890123456", 2_000, 2_000), /already/);
});
test("only a fresh claimed command can begin once, after the countdown", () => {
  const device = pc(); requestShutdown(device, id, 0, 0);
  assert.equal(transition(device, id, "begin", 1_000).execute, false);
  assert.equal(transition(device, id, "claim", 1_000).command.status, "countdown");
  assert.equal(transition(device, id, "begin", 10_000).execute, false);
  assert.equal(transition(device, id, "begin", 31_000).execute, true);
  assert.equal(transition(device, id, "begin", 31_001).execute, false);
  assert.equal(transition(device, id, "accepted", 32_000).command.status, "accepted");
});
test("cancel, disable, and expiry prevent execution after reconnection", () => {
  for (const interruption of ["cancel", "disable", "expire"]) {
    const device = pc(); requestShutdown(device, id, 0, 0); transition(device, id, "claim", 1_000);
    if (interruption === "cancel") transition(device, id, "cancel", 10_000);
    if (interruption === "disable") device.enabled = false;
    if (interruption === "expire") expireCommands({ devices:[device] }, 61_000);
    assert.equal(transition(device, id, "begin", interruption === "expire" ? 61_000 : 32_000).execute, false);
  }
});
test("delayed delivery cannot start a countdown that outlives its expiry", () => {
  const device = pc(); requestShutdown(device, id, 0, 0);
  assert.equal(transition(device, id, "claim", 31_000).command.status, "pending");
  expireCommands({ devices:[device] }, 60_000);
  assert.equal(device.commands[0].status, "expired");
});
