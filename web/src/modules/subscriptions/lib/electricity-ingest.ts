import { modifyDocument } from "@/lib/db/storage";
import { createHash } from "node:crypto";
import { calendarDateInTimeZone } from "@/lib/timezone";
import type { IncomingSms } from "@/modules/spend/lib/sms";
import { subscriptionsFromPayload } from "./blob";
import { applyElectricityBalance, electricityReceivedAt, parseElectricitySms, ELECTRICITY_SMS_NUMBER } from "./electricity";

export async function ingestElectricitySms(body: IncomingSms) {
  const reject = (error: string, status = 400) => ({ status, json: { ok: false as const, error } });
  if ((body.number || body.sender)?.trim() !== ELECTRICITY_SMS_NUMBER) return reject("Electricity sender must be 137004");
  const parsed = parseElectricitySms(body.message ?? "");
  if (!parsed) return reject("Unrecognized electricity balance reply");
  const instant = new Date();
  const receivedAt = electricityReceivedAt(body.timestamp, instant);
  if (!receivedAt) return reject("Electricity SMS needs its original timestamp (Unix seconds/milliseconds or ISO 8601 with timezone)");
  const operationId = createHash("sha256").update(JSON.stringify([parsed.accountCode, receivedAt.toISOString(), parsed.balance])).digest("hex");
  const result = await modifyDocument("subscriptions/data.json", row => {
    const current = subscriptionsFromPayload(row?.payload);
    const next = applyElectricityBalance(current, parsed, receivedAt, instant);
    return { save: next.data === current ? null : { payload: { data: next.data, updatedAt: instant.toISOString() }, updatedAt: instant }, value: next };
  }, "sms", operationId);
  if (result.error) return reject(result.error, 422);
  return { status: 200, json: { ok: true as const, kind: "electricity_balance", billId: result.billId,
    billFound: parsed.balance > 0, billMonth: calendarDateInTimeZone(undefined, receivedAt).slice(0, 7),
    amount: parsed.balance, updatedBill: result.updatedBill, duplicate: result.duplicate ?? false,
    skipped: result.skipped ?? null } };
}
