import { createFileRoute } from "@tanstack/react-router";
import { documentsConfigured } from "@/lib/coordinator-client";
import { secretsMatch } from "@/lib/secrets";
import { nowInTimeZone } from "@/lib/timezone";
import { ingestIncomingSms } from "@/modules/spend/lib/incoming-sms";
import type { IncomingSms } from "@/modules/spend/lib/sms";

function smsSecret(): string {
  return process.env.SMS_SECRET?.trim() ?? "";
}

export const Route = createFileRoute("/api/")({
  server: {
    handlers: {
      GET: async () =>
        Response.json({
          ok: true,
          hint: "JSON { sender, number, message, timestamp } өгөгдлийг x-sms-secret толгойтой POST хүсэлтээр илгээнэ.",
        }),
      HEAD: async ({ request }) => {
        const expected = smsSecret();
        const status = !expected || !documentsConfigured()
          ? 503
          : secretsMatch(request.headers.get("x-sms-secret"), expected) ? 204 : 401;
        return new Response(null, {
          status,
          headers: { "Cache-Control": "no-store", "X-Life-Sms-Check": "1" },
        });
      },
      POST: async ({ request }) => {
        const expected = smsSecret();
        if (!expected) {
          return Response.json(
            { error: "SMS_SECRET not set" },
            { status: 503 },
          );
        }
        if (!documentsConfigured()) {
          return Response.json(
            { error: "Database not configured" },
            { status: 503 },
          );
        }
        if (!secretsMatch(request.headers.get("x-sms-secret"), expected)) {
          return Response.json({ error: "unauthorized" }, { status: 401 });
        }

        let body: IncomingSms;
        try {
          body = (await request.json()) as IncomingSms;
        } catch {
          return Response.json({ error: "invalid json" }, { status: 400 });
        }

        const message = typeof body?.message === "string" ? body.message.trim() : "";
        if (!message) {
          return Response.json({ error: "missing message" }, { status: 400 });
        }

        try {
          const now = nowInTimeZone();
          const ingested = await ingestIncomingSms(body, now);
          return Response.json(ingested.json, { status: ingested.status });
        } catch (e) {
          const messageText =
            e instanceof Error ? e.message : "Зардлын өгөгдлийг хадгалах боломжгүй боллоо";
          return Response.json({ error: messageText }, { status: 500 });
        }
      },
    },
  },
});
