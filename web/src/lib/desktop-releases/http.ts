import { createHmac, timingSafeEqual } from "node:crypto";
import { notifyAndroidRelease, notifyPlayRelease } from "@/lib/android-releases";
import { getVerifiedSql } from "@/lib/db/client";
import { triggerPusher } from "@/lib/pusher";
import {
  fetchDesktopRelease, installerUrl, isDesktopReleaseAvailable, readBounded, versionPattern,
} from "./manifest";

const headers = { "cache-control": "no-store" };
const channel = "desktop-updates";
const event = "desktop-update-available";

export async function authenticateReleaseRequest(
  request: Request, secret: string, now = Math.floor(Date.now() / 1000),
) {
  const timestamp = request.headers.get("x-life-release-timestamp");
  const signature = request.headers.get("x-life-release-signature");
  if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 300 ||
      !signature || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const body = await readBounded(request.body, 1024);
  const expected = createHmac("sha256", secret).update(timestamp + ".").update(body).digest();
  return timingSafeEqual(Buffer.from(signature, "hex"), expected) ? body : null;
}

function reply(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

export async function notifyRelease(request: Request) {
  const secret = process.env.RELEASE_WEBHOOK_SECRET?.trim();
  if (!secret || secret.length < 32) return reply(503, "Release notifications are unavailable.");

  let input;
  try {
    const body = await authenticateReleaseRequest(request, secret);
    if (!body) return reply(401, "Invalid or expired release signature.");
    input = JSON.parse(body.toString("utf8"));
  } catch {
    return reply(400, "Invalid release request body.");
  }
  if (typeof input?.runId !== "string" || !/^\d{1,24}$/.test(input.runId))
    return reply(400, "Invalid release run ID.");
  if (input.platform === "android") return notifyAndroidRelease(input.runId, input.versionCode);
  if (input.platform === "android-play") return notifyPlayRelease(input.versionCode);
  if (input.platform !== undefined || typeof input.version !== "string" || !versionPattern.test(input.version))
    return reply(400, "Invalid desktop release version.");
  return notifyDesktopRelease(input);
}

async function notifyDesktopRelease(input: { version: string; runId: string }) {
  const publicKey = process.env.DESKTOP_RELEASE_PUBLIC_KEY?.trim();
  if (!publicKey) return reply(503, "Desktop release notifications are unavailable.");
  try {
    const release = await fetchDesktopRelease(publicKey);
    if (!release) return reply(503, "The release manifest is unavailable.");
    if (input.runId !== release.runId || input.version !== release.version)
      return reply(409, "The notification does not match the current published release.");

    const sql = await getVerifiedSql();
    const result = await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(714293, 1)`;
      // Release delivery must never initialize the document or report schemas.
      await tx`create table if not exists desktop_release_notifications (
        channel text primary key, run_number bigint not null, version text not null
      )`;
      const [previous] = await tx<{ run_number: string; version: string }[]>`
        select run_number, version from desktop_release_notifications where channel = ${channel}
      `;
      if (previous && Number(previous.run_number) >= release.runNumber) return "duplicate";
      if (!await isDesktopReleaseAvailable(release))
        throw new Error("Published desktop release assets are unavailable.");
      // Record success after Pusher accepts the broadcast so transient failures can retry.
      if (!await triggerPusher(channel, event, { version: release.version }))
        throw new Error("Desktop release Pusher is unavailable.");
      await tx`
        insert into desktop_release_notifications (channel, run_number, version)
        values (${channel}, ${release.runNumber}, ${release.version})
        on conflict (channel) do update set
          run_number = excluded.run_number, version = excluded.version
      `;
      return "sent";
    });
    return Response.json({ status: result, version: release.version }, { headers });
  } catch (error) {
    console.error("Desktop release notification failed", error instanceof Error ? error.message : "unknown error");
    return reply(503, "Could not notify desktops. Retry this release.");
  }
}

export async function downloadDesktopRelease() {
  const publicKey = process.env.DESKTOP_RELEASE_PUBLIC_KEY?.trim();
  if (!publicKey) return reply(503, "Desktop downloads are unavailable.");
  try {
    const release = await fetchDesktopRelease(publicKey);
    if (!release) return reply(404, "A desktop release has not been published.");
    return new Response(null, { status: 302, headers: { ...headers, location: installerUrl(release) } });
  } catch {
    return reply(503, "Could not read the desktop download link.");
  }
}
