import { requestSync, subscribeSyncComplete } from "@/lib/sync-registry";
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
  const [message, setMessage] = useState<string | null>(null);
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
        setListError(status.error ?? "Cloud not connected");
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

  const showMsg = (m: string) => {
    setMessage(m);
    setTimeout(() => setMessage(null), 5000);
  };

  const downloadLocal = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPng = async () => {
    const el = document.getElementById(chartElementId);
    if (!el) {
      showMsg("Chart element not found");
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

        if (blobReady) {
          const fd = new FormData();
          fd.set("file", blob, filename);
          fd.set("folder", "exports");
          fd.set("filename", filename);
          const up = await uploadBlobFile({ data: fd });
          if (up.ok) {
            showMsg(`PNG saved to cloud: ${up.blob.pathname}`);
            refresh();
            requestSync();
            return;
          }
          // Cloud failed — fall back to local download
          downloadLocal(blob, filename);
          showMsg(`Cloud upload failed (${up.error}). Downloaded locally.`);
        } else {
          downloadLocal(blob, filename);
          showMsg("PNG downloaded locally (cloud not connected).");
        }
      } catch (e) {
        showMsg(e instanceof Error ? e.message : "PNG export failed");
      }
    });
  };

  const exportPdf = async () => {
    startTransition(async () => {
      try {
        const age = settings.targetRetirementAge;
        const filename = `projection-${new Date().toISOString().slice(0, 10)}-age${age}.pdf`;
        const doc = new jsPDF({ unit: "pt", format: "a4" });
        const margin = 48;
        let y = margin;

        doc.setFontSize(18);
        doc.setTextColor(16, 185, 129);
        doc.text("Compound Savings Projection", margin, y);
        y += 28;

        doc.setFontSize(11);
        doc.setTextColor(40, 40, 40);
        const lines = [
          `Generated: ${new Date().toLocaleString()}`,
          `Current balance: ${formatMNT(settings.balance)}`,
          `Product: ${settings.productName} · ${settings.termMonths}-month term`,
          settings.accountNumber.trim()
            ? `Account: ${settings.accountNumber.trim()}`
            : null,
          `Rate: ${settings.monthlyRate}% / mo · ${settings.annualRate}% nominal · ${settings.effectiveAnnualRate}% effective · Tax: ${settings.taxRate}%`,
          `Birthday: ${settings.birthday} · Target age: ${age}`,
          settings.monthlyRate > 0
            ? `This term payout: ${formatMNT(baseProjection.termPayout ?? 0)}`
            : settings.termMonths > 0
              ? `This term payout: ${formatMNT(baseProjection.termPayout ?? 0)}`
              : `Daily interest: ${formatMNT(baseProjection.dailyInterestNow)}`,
          `Accrued this month (gross): ${interestAccrual.grossAccrued == null ? "unknown" : formatMNT(interestAccrual.grossAccrued)}`,
          `Estimated tax: ${interestAccrual.estimatedTax == null ? "unknown" : formatMNT(interestAccrual.estimatedTax)}`,
          `Accrued this month (net estimate): ${interestAccrual.netAccrued == null ? "unknown" : formatMNT(interestAccrual.netAccrued)}`,
          `Projected month-end payout: ${interestAccrual.projectedNet == null ? "unknown" : formatMNT(interestAccrual.projectedNet)}`,
          `Projected at ${age}: ${formatMNT(baseProjection.finalBalance)}`,
          `Total interest: ${formatMNT(baseProjection.totalInterest)}`,
          `Total contributions: ${formatMNT(baseProjection.totalContributions)}`,
          settings.monthlyContribution > 0
            ? `Monthly contribution: ${formatMNT(settings.monthlyContribution)}${
                settings.contributionEndDate
                  ? ` until ${settings.contributionEndDate}`
                  : ""
              }`
            : null,
          `Foresee at ${age}: ${formatMNT(foreseeProjection.finalBalance)}`,
        ].filter(Boolean) as string[];

        for (const line of lines) {
          doc.text(line, margin, y);
          y += 18;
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
            doc.addImage(dataUrl, "PNG", margin, y, 500, 220);
          } catch {
            // skip chart image
          }
        }

        const pdfBlob = doc.output("blob");

        if (blobReady) {
          const fd = new FormData();
          fd.set("file", pdfBlob, filename);
          fd.set("folder", "exports");
          fd.set("filename", filename);
          const up = await uploadBlobFile({ data: fd });
          if (up.ok) {
            showMsg(`PDF saved to cloud: ${up.blob.pathname}`);
            refresh();
            requestSync();
            return;
          }
          downloadLocal(pdfBlob, filename);
          showMsg(`Cloud upload failed (${up.error}). Downloaded locally.`);
        } else {
          downloadLocal(pdfBlob, filename);
          showMsg("PDF downloaded locally (cloud not connected).");
        }
      } catch (e) {
        showMsg(e instanceof Error ? e.message : "PDF export failed");
      }
    });
  };

  const saveSnapshot = () => {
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

      if (blobReady) {
        const up = await uploadJsonSnapshot({ data: { name, payload } });
        if (up.ok) {
          showMsg(`Snapshot uploaded: ${up.blob.pathname}`);
          refresh();
          requestSync();
          return;
        }
        const local = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json",
        });
        downloadLocal(local, name);
        showMsg(`Cloud upload failed (${up.error}). Downloaded locally.`);
      } else {
        const local = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json",
        });
        downloadLocal(local, name);
        showMsg("Snapshot downloaded locally (cloud not connected).");
      }
    });
  };

  const onUploadStatement = (file: File) => {
    startTransition(async () => {
      if (!blobReady) {
        showMsg("Cloud is not connected. Check DATABASE_URL and restart the server.");
        return;
      }
      const fd = new FormData();
      const safe = `statement-${new Date().toISOString().slice(0, 10)}-${file.name}`;
      fd.set("file", file, safe);
      fd.set("folder", "statements");
      fd.set("filename", safe);
      const up = await uploadBlobFile({ data: fd });
      if (up.ok) {
        showMsg(`Uploaded: ${up.blob.pathname}`);
        refresh();
        requestSync();
      } else {
        showMsg(up.error);
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-zinc-100 text-base font-semibold">
          <FolderOpen className="h-4 w-4 text-zinc-400" />
          My Files & Export
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {blobReady ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <Cloud className="h-3.5 w-3.5" />
              {storageInfo.status === "cached" ? "Using saved data — exports will try the cloud" : "Cloud connected — exports go online first"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-400">
              <CloudOff className="h-3.5 w-3.5" />
              Cloud not connected — local download fallback only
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
            Export PNG
          </Button>
          <Button size="sm" variant="secondary" onClick={exportPdf} disabled={pending}>
            <FileDown className="h-4 w-4" />
            Export PDF
          </Button>
          <Button size="sm" variant="secondary" onClick={saveSnapshot} disabled={pending}>
            <FileJson className="h-4 w-4" />
            Save snapshot
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={pending || !blobReady}
          >
            <Upload className="h-4 w-4" />
            Upload statement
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

        {message && (
          <p className="text-xs text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
            {message}
          </p>
        )}

        <div>
          <p className="text-xs font-medium text-zinc-400 mb-2">Stored files</p>
          {!blobReady && (
            <p className="text-xs text-zinc-500 border border-dashed border-zinc-800 rounded-xl p-4 text-center">
              Cloud storage offline. Set{" "}
              <code className="text-zinc-300">DATABASE_URL</code> in{" "}
              <code className="text-zinc-300">.env</code> and restart{" "}
              <code className="text-zinc-300">npm run dev</code>.
              {blobError ? ` (${blobError})` : ""}
            </p>
          )}
          {blobReady && files.length === 0 && (
            <p className="text-xs text-zinc-500">No uploads yet.</p>
          )}
          <ul className="space-y-2">
            {files.map((f) => (
              <li
                key={f.url}
                className="flex items-center justify-between gap-2 text-xs rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-zinc-200 font-medium">{f.pathname}</p>
                  <p className="text-zinc-500">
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
                      Open
                    </a>
                  </Button>
                  <Button size="sm" variant="ghost" asChild>
                    <a href={blobDownloadHref(f.url, false)}>Download</a>
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-zinc-500 hover:text-red-400"
                    onClick={() => {
                      startTransition(async () => {
                        await deleteBlobFile({ data: { url: f.url } });
                        refresh();
                        requestSync();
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
