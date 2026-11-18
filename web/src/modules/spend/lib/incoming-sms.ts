import { ingestElectricitySms } from "@/modules/subscriptions/lib/electricity-ingest";
import { ELECTRICITY_SMS_NUMBER } from "@/modules/subscriptions/lib/electricity";
import { ingestBankSms } from "./sms-ingest";
import type { IngestSmsJson } from "./sms-ingest";
import type { IncomingSms, SmsIngestSource } from "./sms";

function smsText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  return typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
}

/** Both the MacroDroid endpoint and Android relay use the same dispatch. */
export async function ingestIncomingSms(body: IncomingSms, now: Date, source: SmsIngestSource = "relay"): Promise<{
  status: number;
  json: IngestSmsJson & { kind?: string; billId?: string; billFound?: boolean; billMonth?: string; updatedBill?: boolean };
}> {
  if (!body || typeof body !== "object" || typeof body.message !== "string") {
    return { status: 400, json: { ok: false, error: "Expected SMS JSON with a message string" } };
  }
  // Existing MacroDroid templates may serialize phone numbers or Unix times as
  // JSON numbers. Normalize metadata without changing the raw SMS body.
  const sms = { ...body, message: body.message, sender: smsText(body.sender), number: smsText(body.number), timestamp: smsText(body.timestamp) };
  const sender = (sms.number || sms.sender)?.trim();
  if (sender === ELECTRICITY_SMS_NUMBER || /^\s*KOD:/i.test(sms.message)) return ingestElectricitySms(sms);
  return ingestBankSms(sms, now, source);
}
