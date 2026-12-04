import { randomUUID } from "node:crypto";
import { readBounded, versionPattern } from "@/lib/desktop-releases/manifest";
import { triggerPusher } from "@/lib/pusher";

const origin = "https://download.glpzghoo.space";
const androidManifestPath = "/android/latest.json";
const options = { redirect: "error", cache: "no-store" } as const;
const headers = { "cache-control": "no-store" };

function androidManifestUrl(): URL {
  const url = new URL(androidManifestPath, origin);
  url.searchParams.set("check", randomUUID());
  return url;
}

export async function checkR2ReleaseStorage(): Promise<{ configured: true; connected: boolean; error?: string }> {
  try {
    const response = await fetch(androidManifestUrl(), {
      ...options, method: "HEAD", signal: AbortSignal.timeout(8_000), headers: { "cache-control": "no-cache" },
    });
    return response.ok ? { configured: true, connected: true }
      : { configured: true, connected: false, error: `R2 release feed returned HTTP ${response.status}.` };
  } catch {
    return { configured: true, connected: false, error: "Cannot reach the R2 release feed." };
  }
}

function reply(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

function validVersionCode(versionCode: unknown): versionCode is number {
  return typeof versionCode === "number" && Number.isInteger(versionCode) && versionCode >= 1 && versionCode <= 2_100_000_000;
}

export async function notifyPlayRelease(versionCode: unknown) {
  if (!validVersionCode(versionCode)) return reply(400, "Invalid Android release version.");
  try {
    if (!await triggerPusher("android-updates", "android-play-update-available", { versionCode }))
      throw new Error("Android release Pusher is unavailable.");
    return Response.json({ status: "sent", versionCode }, { headers });
  } catch (error) {
    console.error("Google Play release notification failed", error instanceof Error ? error.message : "unknown error");
    return reply(503, "Could not notify Google Play devices. Retry this release.");
  }
}

export async function notifyAndroidRelease(runId: string, versionCode: unknown) {
  if (!validVersionCode(versionCode)) return reply(400, "Invalid Android release version.");

  try {
    const response = await fetch(androidManifestUrl(), {
      ...options, signal: AbortSignal.timeout(8_000), headers: { "cache-control": "no-cache" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Release feed returned HTTP ${response.status}.`);
    }
    const release = JSON.parse((await readBounded(response.body, 4096)).toString("utf8"));
    if (release?.schema !== 1 || release.runId !== runId || release.versionCode !== versionCode)
      return reply(409, "The notification does not match the published Android release.");

    const { versionName, sha256, size } = release;
    if (typeof versionName !== "string" || !versionPattern.test(versionName) ||
        typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
        !Number.isInteger(size) || size < 1 || size > 100_000_000) {
      throw new Error("Invalid APK metadata.");
    }
    const apk = new URL(`/android/packages/${versionCode}/${sha256}/Life-${versionName}.apk`, origin);
    const available = await fetch(apk, { ...options, signal: AbortSignal.timeout(8_000), method: "HEAD" });
    if (!available.ok || Number(available.headers.get("content-length")) !== size)
      throw new Error("Published Android APK is unavailable.");
    if (!await triggerPusher("android-updates", "android-update-available", { versionCode }))
      throw new Error("Android release Pusher is unavailable.");

    return Response.json({ status: "sent", versionCode }, { headers });
  } catch (error) {
    console.error("Android release notification failed", error instanceof Error ? error.message : "unknown error");
    return reply(503, "Could not notify Android devices. Retry this release.");
  }
}
