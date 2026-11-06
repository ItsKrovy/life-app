import { useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";

const requestKey = "life:finance-email-request-v1";
type RequestState = { requestId: string; reportId?: string };
export function EmailOverview() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [retrying, setRetrying] = useState(false);
  const request = useRef<RequestState | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(requestKey);
      if (raw) {
        const saved = JSON.parse(raw) as RequestState;
        if (/^[a-zA-Z0-9_-]{16,100}$/.test(saved.requestId)) { request.current = saved; setRetrying(true); setMessage("An earlier request can be retried safely."); }
      }
    } catch { /* Storage is an optional request-retry cache. */ }
    const controller = new AbortController();
    fetch("/api/reports/status", { signal: controller.signal }).then(async response => {
      if (!response.ok) { setEnabled(false); setMessage("Email report status is unavailable. Refresh this page to retry."); return; }
      const status = await response.json();
      setEnabled(status.enabled && status.missing.length === 0);
    }).catch(() => { if (!controller.signal.aborted) { setEnabled(false); setMessage("Email report status is unavailable. Refresh this page to retry."); } });
    return () => controller.abort();
  }, []);

  async function send() {
    if (busy.current || !window.confirm("Are you sure?")) return;
    busy.current = true; setPending(true); setMessage("Preparing your overview…");
    const current = request.current ?? { requestId: crypto.randomUUID() };
    request.current = current;
    setRetrying(true);
    try { sessionStorage.setItem(requestKey, JSON.stringify(current)); } catch { /* optional */ }
    try {
      const response = await fetch(current.reportId ? "/api/reports/retry" : "/api/reports/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(current.reportId ? { reportId: current.reportId } : { requestId: current.requestId }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not request the overview.");
      const report = body.report;
      current.reportId = report.id;
      if (["accepted", "delivered"].includes(report.deliveryStatus)) {
        request.current = null;
        setRetrying(false);
        try { sessionStorage.removeItem(requestKey); } catch { /* optional */ }
        setMessage(report.deliveryStatus === "delivered" ? "Overview delivered to your email." : "Overview accepted for email delivery.");
      } else if (["bounced", "failed"].includes(report.deliveryStatus) || report.lastError === "provider_reconciliation_required") {
        setMessage("The saved report needs a delivery check. See report status before trying another send.");
      } else {
        try { sessionStorage.setItem(requestKey, JSON.stringify(current)); } catch { /* optional */ }
        setMessage("Request saved. Use Retry email request to resume it; daily recovery will also retry.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request interrupted. Retry safely with the same request."); }
    finally { busy.current = false; setPending(false); }
  }

  return <div className="ml-auto min-w-0 max-w-xs text-right text-sm">
    <button type="button" onClick={send} disabled={pending || enabled !== true} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-medium disabled:opacity-50">
      <Mail size={16} aria-hidden="true" />{pending ? "Preparing email…" : retrying ? "Retry email request" : "Email overview now"}
    </button>
    <p role="status" aria-live="polite" className="mt-2 text-xs opacity-75">{message || (enabled === false ? "Finance email setup is pending." : "Last week's same weekday through now, sent to your configured inbox.")}</p>
  </div>;
}
