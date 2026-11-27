import { useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { aiStore } from "./lib/store";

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
        if (/^[a-zA-Z0-9_-]{16,100}$/.test(saved.requestId)) { request.current = saved; setRetrying(true); setMessage("Өмнөх хүсэлтийг аюулгүй дахин туршиж үзэх боломжтой."); }
      }
    } catch { /* Storage is an optional request-retry cache. */ }
    const controller = new AbortController();
    fetch("/api/reports/status", { signal: controller.signal }).then(async response => {
      if (!response.ok) { setEnabled(false); setMessage("Цахим шуудангийн тайлангийн байдал олдохгүй байна. Энэ хуудсыг сэргээж дахин туршаарай."); return; }
      const status = await response.json();
      setEnabled(status.enabled && status.missing.length === 0);
    }).catch(() => { if (!controller.signal.aborted) { setEnabled(false); setMessage("Цахим шуудангийн тайлангийн байдал олдохгүй байна. Энэ хуудсыг сэргээж дахин туршаарай."); } });
    return () => controller.abort();
  }, []);

  async function send() {
    if (busy.current || !window.confirm("Та итгэлтэй байна уу?")) return;
    busy.current = true; setPending(true); setMessage("Үзэл баримтлалаа бэлтгэж байна…");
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
      if (!response.ok) throw new Error(body.error ?? "Нийтлэлийг хүсэхгүй байна.");
      void aiStore.refresh();
      const report = body.report;
      current.reportId = report.id;
      if (["accepted", "delivered"].includes(report.deliveryStatus)) {
        request.current = null;
        setRetrying(false);
        try { sessionStorage.removeItem(requestKey); } catch { /* optional */ }
        setMessage(report.deliveryStatus === "delivered" ? "Таны имэйлд хүргэгдсэн ерөнхий мэдээ." : "Дээрх мэдээллийг имэйлээр хүргэхээр хүлээн авлаа.");
      } else if (["bounced", "failed"].includes(report.deliveryStatus) || report.lastError === "provider_reconciliation_required") {
        setMessage("Сахиулсан тайланг хүргэх шалгалт хэрэгтэй. Өөр илгээхээс өмнө тайлангийн байдлыг үзнэ үү.");
      } else {
        try { sessionStorage.setItem(requestKey, JSON.stringify(current)); } catch { /* optional */ }
        setMessage("Залбирлыг хадгалсан. Одоо дахин эхлүүлэхээр дахин оролдох имэйлийн хүсэлтийг ашиглана уу эсвэл өдөр тутмын автомат дахин туршихыг хүлээ.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Үргэлжлүүлэлт завсарлагдсан. Аюулгүйгээр ижил хүсэлтээр дахин туршаарай."); }
    finally { busy.current = false; setPending(false); }
  }

  return <div className="space-y-2 text-sm">
    <Button type="button" onClick={send} disabled={pending || enabled !== true}>
      <Mail size={16} aria-hidden="true" />{pending ? "Имэйлийг бэлтгэж байна…" : retrying ? "Имэйлийн хүсэлтээ дахин туршаарай" : "Тоймыг имэйлээр илгээх"}
    </Button>
    <p role="status" className="text-muted-foreground">{message || (enabled === false ? "Санхүүгийн имэйлийн тохируулга хүлээж байна." : "Өнгөрсөн долоо хоног бол одоо хүртэлх долоо хоногийн нэгэн адил өдөр бөгөөд энд хадгалж, захиалгын хайрцагт илгээгдэнэ.")}</p>
  </div>;
}
