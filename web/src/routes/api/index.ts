import { createFileRoute } from "@tanstack/react-router";
import { documentsConfigured } from "@/lib/coordinator-client";
import { authorizeSmsRelay } from "@/lib/auth-v2.server";
import { nowInTimeZone } from "@/lib/timezone";
import { ingestIncomingSms } from "@/modules/spend/lib/incoming-sms";
import type { IncomingSms } from "@/modules/spend/lib/sms";

export const Route = createFileRoute("/api/")({
  server: {
    handlers: {
      GET: async () =>
        Response.json({
          ok: true,
          hint: "JSON { sender, number, message, timestamp } өгөгдлийг x-sms-secret толгойтой POST хүсэлтээр илгээнэ.",
        }),
      HEAD: async ({ request }) => {
        const auth = await authorizeSmsRelay(request);
        const status = !documentsConfigured() || auth === "unavailable" ? 503 : auth === "allowed" ? 204 : 401;
        return new Response(null, {
          status,
          headers: { "Cache-Control": "no-store", "X-Life-Sms-Check": "1" },
        });
      },
      POST: async ({ request }) => {
        const auth = await authorizeSmsRelay(request);
        if (auth === "unavailable") {
          return Response.json(
            { error: "SMS relay authentication unavailable" },
            { status: 503 },
          );
        }
        if (!documentsConfigured()) {
          return Response.json(
            { error: "Database not configured" },
            { status: 503 },
          );
        }
        if (auth !== "allowed") {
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
        } catch {
          return Response.json({ error: "Зардлын өгөгдлийг хадгалах боломжгүй боллоо" }, { status: 500 });
        }
      },
    },
  },
});
