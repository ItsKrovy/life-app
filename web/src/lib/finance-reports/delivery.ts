import { createHmac, timingSafeEqual } from "node:crypto";
import type { DeliveryEvent } from "./repository";
import type { ReportRun } from "./types";

export class DeliveryError extends Error {
  constructor(message: string, readonly uncertain: boolean, readonly transient: boolean) { super(message); }
}
export const providerKey = (r: ReportRun) => `finance-report/${r.kind}/${r.id}/${r.revision}`;

export async function sendReport(run: ReportRun, fetcher = fetch): Promise<string> {
  if (!run.rendered || !process.env.RESEND_API_KEY) throw new DeliveryError("email_not_configured", false, false);
  let response: Response;
  try {
    response = await fetcher("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`, "Content-Type": "application/json", "Idempotency-Key": providerKey(run) },
      body: JSON.stringify({ from: run.sender, to: [run.recipient], subject: run.rendered.subject,
        html: run.rendered.html, text: run.rendered.text, tags: [{ name: "finance_report_id", value: run.id }] }),
    });
  } catch { throw new DeliveryError("email_response_unknown", true, true); }
  if (!response.ok) throw new DeliveryError(`email_http_${response.status}`, response.status >= 500 || response.status === 408, response.status >= 500 || [408, 409, 429].includes(response.status));
  try {
    const body = await response.json();
    if (typeof body.id !== "string" || !body.id) throw new Error();
    return body.id;
  } catch { throw new DeliveryError("email_acceptance_unknown", true, true); }
}

/** Operator reconciliation reads provider records; it never sends another email. */
export async function reconcileReport(run: ReportRun, emailId = run.providerEmailId, fetcher = fetch): Promise<DeliveryEvent> {
  if (!emailId || !/^[a-zA-Z0-9_-]{8,100}$/.test(emailId) || !run.rendered || !process.env.RESEND_API_KEY) throw new Error("email_reconciliation_unavailable");
  const response = await fetcher(`https://api.resend.com/emails/${encodeURIComponent(emailId)}`, {
    signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}` },
  });
  if (!response.ok) throw new Error(`email_reconciliation_http_${response.status}`);
  const email = await response.json();
  if (email.id !== emailId || !Array.isArray(email.to) || email.to.length !== 1 || email.to[0] !== run.recipient || email.subject !== run.rendered.subject ||
    !Array.isArray(email.tags) || !email.tags.some((t: { name: string; value: string }) => t.name === "finance_report_id" && t.value === run.id)) throw new Error("email_reconciliation_mismatch");
  const type = ["bounced", "failed", "delivered"].includes(email.last_event) ? `email.${email.last_event}` : "email.sent";
  return { id: `reconcile/${emailId}/${email.last_event}`, emailId, reportId: run.id, type, at: new Date().toISOString() };
}

/** Svix verification over exact raw bytes, with timestamp and replay protection. */
export function verifyDeliveryEvent(body: string, headers: Headers, secret: string, now = new Date()): DeliveryEvent {
  const id = headers.get("svix-id"), timestamp = headers.get("svix-timestamp"), signatures = headers.get("svix-signature");
  if (!secret.startsWith("whsec_") || !id || !timestamp || !/^\d+$/.test(timestamp) || !signatures || Math.abs(now.getTime() / 1000 - Number(timestamp)) > 300) throw new Error("invalid_webhook");
  const secretBytes = Buffer.from(secret.slice(6), "base64");
  if (secretBytes.length < 16) throw new Error("invalid_webhook");
  const expected = createHmac("sha256", secretBytes).update(`${id}.${timestamp}.${body}`).digest();
  const verified = signatures.split(" ").some(s => {
    const [version, signature] = s.split(",");
    if (version !== "v1" || !signature) return false;
    const bytes = Buffer.from(signature, "base64");
    return bytes.length === expected.length && timingSafeEqual(bytes, expected);
  });
  if (!verified) throw new Error("invalid_webhook");
  const payload = JSON.parse(body);
  if (typeof payload.type !== "string" || typeof payload.data?.email_id !== "string" || !Number.isFinite(Date.parse(payload.created_at))) throw new Error("invalid_webhook_payload");
  const tags = payload.data.tags;
  const reportId = Array.isArray(tags) ? tags.find((t: { name: string }) => t.name === "finance_report_id")?.value : tags?.finance_report_id;
  return { id, emailId: payload.data.email_id, type: payload.type, at: new Date(payload.created_at).toISOString(), reportId: typeof reportId === "string" ? reportId : null };
}
