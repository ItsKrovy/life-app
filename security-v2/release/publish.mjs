import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { publishApproved } from "./approval.mjs";

async function readHandoff(path, limit) {
  const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await input.stat();
    if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error("Invalid approval handoff file");
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await input.read({ buffer });
    if (bytesRead !== info.size) throw new Error("Approval handoff file changed");
    return buffer.subarray(0, bytesRead);
  } finally {
    await input.close();
  }
}

// Install this launcher and its adjacent policy together outside the candidate
// checkout. Only an operator or the independent publisher service invokes it.
try {
  if (process.platform !== "linux" || process.argv.length !== 4) {
    throw new Error("Usage on the Linux publisher: publish.mjs <destination> <absolute-handoff-directory>");
  }
  const [, , destination, inbox] = process.argv;
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(destination) || !isAbsolute(inbox)) throw new Error("Invalid publisher arguments");
  const config = new URL("./publisher-policy.mjs", import.meta.url);
  const info = await lstat(config);
  if (!info.isFile() || (info.uid !== 0 && info.uid !== process.getuid()) || (info.mode & 0o022) !== 0) {
    throw new Error("Publisher policy must be installed independently of candidate CI");
  }
  const { destinations } = await import(config.href);
  const target = Object.hasOwn(destinations, destination) && destinations[destination];
  if (!target || destination !== target.policy.destination || !isAbsolute(target.state)) throw new Error("Unknown publisher destination");
  const [payload, signature] = await Promise.all([
    readHandoff(join(inbox, "approval.json"), 16_384),
    readHandoff(join(inbox, "approval.sig"), 64),
  ]);
  const receipt = await publishApproved({ ...target, inbox, payload, signature });
  console.log(receipt);
} catch (error) {
  // The operator examines the private journal. Provider responses can contain
  // signed URLs or other values that do not belong in publish job output.
  console.error(error.code === "EEXIST" ? "A release is active or awaiting reconciliation."
    : "Release stopped. Check the handoff, publisher policy and private journal.");
  process.exitCode = 1;
}
