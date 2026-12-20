import { generateKeyPairSync } from "node:crypto";

// An unknown public key exercises the deployed route and database lookup without
// enrolling a device, issuing a challenge or using anyone's credentials.
async function check(origin, platform) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const wire = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const response = await fetch(`${origin}/api/${platform}/device/resume/start`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(platform === "web" && { Origin: origin }) },
    body: JSON.stringify({ publicKey: wire }),
  });
  const result = await response.json();
  if (response.status === 404 && result?.error === "device_not_trusted") return;
  if (response.status === 404 && result?.error === "not_found") throw new Error("missing route");
  throw new Error("unexpected response");
}

const [, , origin, selected] = process.argv;
const platforms = ["windows", "android", "web", "tauri"];
if (!URL.canParse(origin) || new URL(origin).origin !== origin || !origin.startsWith("https://") ||
    (selected && !platforms.includes(selected)) || process.argv.length > 4) {
  console.error("Usage: node check-device-trust.mjs <HTTPS issuer origin> [windows|android|web|tauri]");
  process.exitCode = 1;
} else {
  for (const platform of selected ? [selected] : platforms) {
    try {
      await check(origin, platform);
      console.log(`${platform} device renewal route and key lookup verified.`);
    } catch (error) {
      const reason = error.message === "missing route" ? "issuer lacks the renewal route" : "check issuer connectivity and schema";
      console.error(`${platform} device renewal unavailable, ${reason}.`);
      process.exitCode = 1;
    }
  }
}
