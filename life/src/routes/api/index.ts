import { createFileRoute } from "@tanstack/react-router";
import { isDatabaseConfigured } from "@/lib/db/storage";
import { secretsMatch } from "@/lib/secrets";
import { nowInTimeZone } from "@/lib/timezone";
import { loadPlannerSettings } from "@/modules/savings/lib/planner-blob";
import { publishExpenseAdded } from "@/modules/spend/lib/realtime";
import { loadSpendData, saveSpendData } from "@/modules/spend/lib/spend-blob";
import { latestRevenue, survivalSnapshot } from "@/modules/spend/lib/revenue";
import { applySms, type IncomingSms } from "@/modules/spend/lib/sms";

function smsSecret(): string {
  return process.env.SMS_SECRET?.trim() ?? "";
}

export const Route = createFileRoute("/api/")({
  server: {
    handlers: {
      GET: async () =>
        Response.json({
          ok: true,
          hint: "POST JSON { sender, number, message, timestamp } with header x-sms-secret",
        }),
      POST: async ({ request }) => {
        const expected = smsSecret();
        if (!expected) {
          return Response.json(
            { error: "SMS_SECRET not set" },
            { status: 503 },
          );
        }
        if (!isDatabaseConfigured()) {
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

        const message = (body.message ?? "").trim();
        if (!message) {
          return Response.json({ error: "missing message" }, { status: 400 });
        }

        try {
          const now = nowInTimeZone();
          const current = await loadSpendData();
          const result = applySms(current, message, now);
          if (result.skipped === "not_debit") {
            return Response.json(
              { ok: false, skipped: "not a debit" },
              { status: 200 },
            );
          }
          if (result.skipped === "unparsed") {
            return Response.json(
              { ok: false, skipped: "unparsed" },
              { status: 200 },
            );
          }
          if (!result.duplicate) {
            await saveSpendData(result.data);
          }
          const addedNew =
            !result.duplicate &&
            !result.skipped &&
            Boolean(result.expense) &&
            result.data.expenses.length > current.expenses.length;
          if (result.startedCycle || (addedNew && result.expense)) {
            const savings = await loadPlannerSettings();
            await publishExpenseAdded(result.data, {
              addedExpenses: result.expense ? [result.expense] : [],
              savings,
              now,
            });
          }
          const snap = survivalSnapshot(
            result.data.revenue,
            result.data.expenses,
            now,
          );
          return Response.json({
            ok: true,
            duplicate: result.duplicate,
            skipped: result.skipped,
            startedCycle: Boolean(result.startedCycle),
            expenseId: result.expense?.id ?? null,
            amount:
              result.expense?.amount ??
              (result.startedCycle
                ? Math.round(latestRevenue(result.data.revenue)?.amount ?? 0)
                : null),
            remaining: snap.remaining,
          });
        } catch (e) {
          const messageText =
            e instanceof Error ? e.message : "Failed to save spend data";
          return Response.json({ error: messageText }, { status: 500 });
        }
      },
    },
  },
});
