import { subscribeSyncComplete } from "@/lib/sync-registry";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  FileDown,
  FileJson,
  ImageIcon,
  Loader2,
  Trash2,
  Upload,
  FolderOpen,
  Cloud,
  CloudOff,
} from "lucide-react";
import { toPng } from "html-to-image";
import { jsPDF } from "jspdf";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  deleteBlobFile,
  getBlobStatus,
  listBlobFiles,
  uploadBlobFile,
  uploadJsonSnapshot,
  type BlobFileMeta,
} from "@/lib/blob.functions";
import { downloadBlob } from "@/lib/download";
import { formatMNT } from "@/lib/format";
import type { PlannerState } from "@/modules/savings/hooks/use-planner-state";

type Props = {
  state: PlannerState;
  chartElementId?: string;
};

function blobDownloadHref(url: string, inline = false) {
  const params = new URLSearchParams({ url });
  if (inline) params.set("inline", "1");
  return `/api/blob/download?${params.toString()}`;
}

export function MyFiles({ state, chartElementId = "projection-chart" }: Props) {
  const [files, setFiles] = useState<BlobFileMeta[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [statementResult, setStatementResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { settings, baseProjection, foreseeProjection, interestAccrual, storageInfo } = state;

  // Prefer live global storage status (header indicator); fall back until it hydrates
  const blobReady =
    storageInfo.blob?.connected === true ||
    storageInfo.status === "cached" ||
    storageInfo.status === "synced" ||
    storageInfo.status === "syncing";
  const blobError =
    listError ||
    (blobReady ? null : storageInfo.blob?.error || storageInfo.error);

  const refresh = useCallback(() => {
    startTransition(async () => {
      const status = await getBlobStatus();
      if (!status.connected) {
        setFiles([]);
        setListError(status.error ?? "Үүл холбогдсонгүй");
        return;
      }
      setListError(null);
      const res = await listBlobFiles({ data: {} });
      if (res.ok) {
        setFiles(res.files);
        try { localStorage.setItem("life:savings-files-v1", JSON.stringify(res.files)); }
        catch { /* Cache is optional. */ }
      }
      else setListError(res.error);
    });
  }, []);

  useEffect(() => {
    let cached = false;
    try {
      const saved = JSON.parse(localStorage.getItem("life:savings-files-v1") ?? "null");
      if (Array.isArray(saved)) { setFiles(saved); cached = true; }
    } catch { /* First use needs a file listing. */ }
    if (!cached) refresh();
    return subscribeSyncComplete(refresh);
  }, [refresh]);

  async function saveExportFile(blob: Blob, filename: string, format: "PNG" | "PDF") {
    if (blobReady) {
      const data = new FormData();
      data.set("file", blob, filename);
      data.set("folder", "exports");
      data.set("filename", filename);
      const result = await uploadBlobFile({ data }).catch(() => null);
      if (result?.ok) {
        toast.success(`${format} файлыг үүлэн санд хадгаллаа`);
        refresh();
        return;
      }
    }

    downloadBlob(blob, filename);
    if (blobReady) {
      toast.warning(`Үүлэн санд хадгалж чадсангүй. ${format} файлыг татаж эхэллээ.`);
    } else {
      toast.success(`${format} файлыг татаж эхэллээ`);
    }
  }

  const exportPng = () => {
    setExportError(null);
    const el = document.getElementById(chartElementId);
    if (!el) {
      setExportError("Проекцийн диаграммыг ашиглах боломжгүй байна. Нийт үзлэгийг нээж дахин туршаарай.");
      return;
    }
    startTransition(async () => {
      try {
        const dataUrl = await toPng(el, {
          cacheBust: true,
          backgroundColor: "#09090b",
          pixelRatio: 2,
        });
        const age = settings.targetRetirementAge;
        const filename = `projection-${new Date().toISOString().slice(0, 10)}-age${age}.png`;

        const res = await fetch(dataUrl);
        const blob = await res.blob();

        await saveExportFile(blob, filename, "PNG");
      } catch {
        setExportError("PNG-ийг экспортлож чадаагүй. Дахин туршаарай.");
      }
    });
  };

  const exportPdf = () => {
    setExportError(null);
    startTransition(async () => {
      try {
        const age = settings.targetRetirementAge;
        const filename = `projection-${new Date().toISOString().slice(0, 10)}-age${age}.pdf`;
        const doc = new jsPDF({ unit: "pt", format: "a4", putOnlyUsedFonts: true });
        const font = await fetch("/fonts/life-report.ttf");
        if (!font.ok) throw new Error("PDF-ийн үсгийн фонтыг ачаалж чадсангүй.");
        const bytes = new Uint8Array(await font.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        doc.addFileToVFS("LifeReport.ttf", btoa(binary));
        doc.addFont("LifeReport.ttf", "LifeReport", "normal");
        doc.setFont("LifeReport");

        const margin = 48;
        const width = doc.internal.pageSize.getWidth() - 2 * margin;
        const bottom = doc.internal.pageSize.getHeight() - margin;
        let y = margin;

        doc.setFontSize(18);
        doc.setTextColor(16, 185, 129);
        doc.text("Нийлмэл хүүтэй хадгаламжийн тооцоо", margin, y);
        y += 28;

        doc.setFontSize(11);
        doc.setTextColor(40, 40, 40);
        const lines = [
          `Гаргасан огноо: ${new Date().toLocaleString("mn-MN")}`,
          `Одоогийн үлдэгдэл: ${formatMNT(settings.balance)}`,
          `Бүтээгдэхүүн: ${settings.productName} · ${settings.termMonths} сарын хугацаатай`,
          settings.accountNumber.trim()
            ? `Данс: ${settings.accountNumber.trim()}`
            : null,
          `Хүү: сард ${settings.monthlyRate}% · жилийн ${settings.annualRate}% · бодит ${settings.effectiveAnnualRate}% · татвар ${settings.taxRate}%`,
          `Төрсөн огноо: ${settings.birthday} · Зорилтот нас: ${age}`,
          settings.monthlyRate > 0
            ? `Энэ хугацааны хүүгийн орлого: ${formatMNT(baseProjection.termPayout ?? 0)}`
            : settings.termMonths > 0
              ? `Энэ хугацааны хүүгийн орлого: ${formatMNT(baseProjection.termPayout ?? 0)}`
              : `Өдрийн хүү: ${formatMNT(baseProjection.dailyInterestNow)}`,
          `Энэ сарын нийт хуримтлагдсан хүү: ${interestAccrual.grossAccrued == null ? "тодорхойгүй" : formatMNT(interestAccrual.grossAccrued)}`,
          `Тооцоолсон татвар: ${interestAccrual.estimatedTax == null ? "тодорхойгүй" : formatMNT(interestAccrual.estimatedTax)}`,
          `Энэ сарын цэвэр хүүгийн тооцоо: ${interestAccrual.netAccrued == null ? "тодорхойгүй" : formatMNT(interestAccrual.netAccrued)}`,
          `Сарын эцэст авах хүүгийн тооцоо: ${interestAccrual.projectedNet == null ? "тодорхойгүй" : formatMNT(interestAccrual.projectedNet)}`,
          `${age} насны үлдэгдлийн тооцоо: ${formatMNT(baseProjection.finalBalance)}`,
          `Нийт хүү: ${formatMNT(baseProjection.totalInterest)}`,
          `Нэмж хийсэн нийт орлого: ${formatMNT(baseProjection.totalContributions)}`,
          settings.monthlyContribution > 0
            ? `Сар бүр нэмж хийх дүн: ${formatMNT(settings.monthlyContribution)}${
                settings.contributionEndDate
                  ? ` · ${settings.contributionEndDate} хүртэл`
                  : ""
              }`
            : null,
          `Өөр хувилбараар ${age} насанд: ${formatMNT(foreseeProjection.finalBalance)}`,
        ].filter(Boolean) as string[];

        for (const line of lines) {
          const wrapped = doc.splitTextToSize(line, width) as string[];
          if (y + wrapped.length * 18 > bottom) {
            doc.addPage();
            y = margin;
          }
          doc.text(wrapped, margin, y);
          y += wrapped.length * 18;
        }

        const el = document.getElementById(chartElementId);
        if (el) {
          try {
            const dataUrl = await toPng(el, {
              cacheBust: true,
              backgroundColor: "#09090b",
              pixelRatio: 1.5,
            });
            y += 12;
            if (y + 220 > bottom) {
              doc.addPage();
              y = margin;
            }
            doc.addImage(dataUrl, "PNG", margin, y, width, 220);
          } catch {
            // skip chart image
          }
        }

        const pdfBlob = doc.output("blob");

        await saveExportFile(pdfBlob, filename, "PDF");
      } catch {
        setExportError("PDF-ийг экспортлож чадаагүй. Дахин туршаарай.");
      }
    });
  };

  const saveSnapshot = () => {
    setExportError(null);
    startTransition(async () => {
      const date = new Date().toISOString().slice(0, 7);
      const name = `snapshot-real-balance-${date}.json`;
      const payload = {
        savedAt: new Date().toISOString(),
        settings,
        projection: {
          finalBalance: baseProjection.finalBalance,
          totalInterest: baseProjection.totalInterest,
          dailyInterest: baseProjection.dailyInterestNow,
        },
      };

      try {
        if (blobReady) {
          const result = await uploadJsonSnapshot({ data: { name, payload } }).catch(() => null);
          if (result?.ok) {
            toast.success("Үүлд хадгалагдсан цутгал зураг");
            refresh();
            return;
          }
        }

        const local = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        downloadBlob(local, name);
        if (blobReady) {
          toast.warning("Үүлэн санд хадгалж чадсангүй. Нөөц файлыг татаж эхэллээ.");
        } else {
          toast.success("Зураг авалтын тасалбар эхэллээ");
        }
      } catch {
        setExportError("Зураг авалтыг хадгалж чадаагүй. Дахин туршаарай.");
      }
    });
  };

  const onUploadStatement = (file: File) => {
    setStatementResult(null);
    startTransition(async () => {
      if (!blobReady) {
        setStatementResult({ ok: false, message: "Сүлд хадгаламж ашиглагдахгүй байна. Сүлжээг дахин холбож, дахин татаж авахыг туршаарай." });
        return;
      }
      const fd = new FormData();
      const safe = `statement-${new Date().toISOString().slice(0, 10)}-${file.name}`;
      fd.set("file", file, safe);
      fd.set("folder", "statements");
      fd.set("filename", safe);
      const up = await uploadBlobFile({ data: fd }).catch(() => null);
      if (up?.ok) {
        setStatementResult({ ok: true, message: `Тавигдсан ${up.blob.pathname}` });
        refresh();
      } else {
        setStatementResult({ ok: false, message: up?.error ?? "Захиалгыг татаж чадахгүй байна. Дахин туршаарай." });
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
          <FolderOpen className="h-4 w-4 text-muted-foreground" />
          Миний файлууд болон экспортын систем
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {blobReady ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <Cloud className="h-3.5 w-3.5" />
              {storageInfo.status === "cached" ? "Хадгалсан өгөгдлийг ашиглаж байна. Экспортыг үүлэн санд хадгалахыг оролдоно." : "Үүлэн сантай холбогдсон. Экспортыг эхлээд үүлэн санд хадгална."}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-400">
              <CloudOff className="h-3.5 w-3.5" />
              Үүлэн сантай холбогдоогүй. Экспортыг энэ төхөөрөмжид татна.
            </span>
          )}
        </div>
        {blobError && (
          <p className="text-xs text-red-400/90">{blobError}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={exportPng} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
            Экспортын PNG
          </Button>
          <Button size="sm" variant="secondary" onClick={exportPdf} disabled={pending}>
            <FileDown className="h-4 w-4" />
            PDF экспортлох
          </Button>
          <Button size="sm" variant="secondary" onClick={saveSnapshot} disabled={pending}>
            <FileJson className="h-4 w-4" />
            Зургийг хадгалах
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={pending || !blobReady}
          >
            <Upload className="h-4 w-4" />
            Татаж авах мэдэгдэл
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadStatement(f);
              e.target.value = "";
            }}
          />
        </div>

        {exportError && <p role="alert" className="text-sm text-destructive">{exportError}</p>}
        {statementResult && (
          <p role={statementResult.ok ? "status" : "alert"} className={`text-xs ${statementResult.ok ? "text-[var(--success)]" : "text-destructive"}`}>
            {statementResult.message}
          </p>
        )}

        <div>
          <p className="text-xs font-medium text-muted-foreground mb-2">Санах файлууд</p>
          {!blobReady && (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-xl p-4 text-center">
              Үүлэнгийн хадгаламж офлайн. Тодорхойлолт{" "}
              <code className="text-foreground">DATABASE_URL</code> дотор{" "}
              <code className="text-foreground">.env</code> болон дахин эхлүүлнэ{" "}
              <code className="text-foreground">npm run dev</code>.
              {blobError ? ` (${blobError})` : ""}
            </p>
          )}
          {blobReady && files.length === 0 && (
            <p className="text-xs text-muted-foreground">Одоог хүртэл ямар ч татаж аваагүй.</p>
          )}
          <ul className="space-y-2">
            {files.map((f) => (
              <li
                key={f.url}
                className="flex items-center justify-between gap-2 text-xs rounded-lg border border-border bg-background/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-foreground font-medium">{f.pathname}</p>
                  <p className="text-muted-foreground">
                    {f.uploadedAt ? new Date(f.uploadedAt).toLocaleString() : ""}
                    {f.size ? ` · ${(f.size / 1024).toFixed(1)} KB` : ""}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button size="sm" variant="ghost" asChild>
                    <a
                      href={blobDownloadHref(f.url, true)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Нээх
                    </a>
                  </Button>
                  <Button size="sm" variant="ghost" asChild>
                    <a href={blobDownloadHref(f.url, false)}>Татах</a>
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-red-400"
                    onClick={() => {
                      startTransition(async () => {
                        await deleteBlobFile({ data: { url: f.url } });
                        refresh();
                      });
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
