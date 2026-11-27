import { FastingConflictDetails } from "@/modules/fasting/conflict";
import { Cloud, Download, HardDrive, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  downloadConflictCopy,
  formatBytes,
  formatSyncTime,
  getConflicts,
  getServerConflicts,
  sideHints,
  subscribeConflicts,
  type SyncConflict,
  type SyncConflictChoice,
} from "@/lib/sync-conflict";

export function SyncConflictDialog() {
  const conflicts = useSyncExternalStore(
    subscribeConflicts,
    getConflicts,
    getServerConflicts
  );
  const current = conflicts[0] ?? null;

  if (!current) return null;

  return (
    <ConflictPanel
      key={current.id}
      conflict={current}
      remaining={conflicts.length}
    />
  );
}

function ConflictPanel({
  conflict,
  remaining,
}: {
  conflict: SyncConflict;
  remaining: number;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<SyncConflictChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hints = sideHints(conflict.local, conflict.remote);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      previousFocus?.focus();
    };
  }, []);

  async function onChoose(choice: SyncConflictChoice) {
    if (busy) return;
    setBusy(choice);
    setError(null);
    try {
      await conflict.resolve(choice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Хувилбарыг хадгалж чадсангүй");
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-black/70" aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input, select, textarea, a[href], [tabindex="0"]');
          if (!controls?.length) { event.preventDefault(); return; }
          const first = controls[0], last = controls[controls.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }}
        className="relative z-10 grid w-full max-w-2xl gap-4 rounded-2xl border border-amber-500/25 bg-background p-5 shadow-2xl outline-none sm:p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
            <TriangleAlert className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <h2
              id={titleId}
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Зөрүүтэй {conflict.title} · хувилбарууд
            </h2>
            <p id={descriptionId} className="text-sm text-muted-foreground">
              {conflict.turnOffSync
                ? "Синк хийх хувилбараа сонгоно уу. Хоёуланг нь хадгалах бол үүлэн синкийг унтраана уу."
                : "Энэ төхөөрөмжийн болон үүлэн сангийн өгөгдөл зөрж байна. Өөрчилсөн огноо, хэмжээг харьцуулж, үлдээх хувилбараа сонгоно уу. Хоёуланг нь хадгалах бол солигдох хувилбарыг эхлээд татаж аваарай."}
            </p>
            {remaining > 1 ? (
              <p className="text-xs text-amber-400/90">
                {remaining} модулууд сонголт хэрэгтэй. Энэ бол 1 {remaining}.
              </p>
            ) : null}
          </div>
        </div>

        {conflict.id === "fasting" && <FastingConflictDetails local={conflict.local.payload} remote={conflict.remote.payload}/>}
        <div className="grid gap-3 sm:grid-cols-2">
          <CopyCard
            label="Энэ төхөөрөмж"
            icon={HardDrive}
            side={conflict.local}
            newer={hints.localNewer}
            larger={hints.localLarger}
            filename={`my-personal-space-${conflict.id}-this-device.json`}
            busy={busy === "local"}
            disabled={Boolean(busy)}
            actionLabel="Төхөөрөмжийн хувилбарыг хадгалах"
            onKeep={() => onChoose("local")}
          />
          <CopyCard
            label="Үүлэн сан"
            icon={Cloud}
            side={conflict.remote}
            newer={hints.remoteNewer}
            larger={hints.remoteLarger}
            filename={`my-personal-space-${conflict.id}-cloud.json`}
            busy={busy === "blob"}
            disabled={Boolean(busy)}
            actionLabel="Үүлэн сангийн хувилбарыг хадгалах"
            onKeep={() => onChoose("blob")}
          />
        </div>

        {conflict.turnOffSync ? (
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            disabled={Boolean(busy)}
            onClick={() => {
              setError(null);
              void conflict.turnOffSync?.().catch((err: Error) => setError(err.message));
            }}
          >
            Үүлэн синкийг унтраах
          </Button>
        ) : null}
        {error ? (
          <p className="text-sm text-red-400" role="alert">
            {error}
          </p>
        ) : !conflict.turnOffSync ? (
          <p className="text-[11px] text-muted-foreground">
            Нэг хувилбар сонгож байж синк хийнэ.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CopyCard({
  label,
  icon: Icon,
  side,
  newer,
  larger,
  filename,
  busy,
  disabled,
  actionLabel,
  onKeep,
}: {
  label: string;
  icon: typeof HardDrive;
  side: SyncConflict["local"];
  newer: boolean;
  larger: boolean;
  filename: string;
  busy: boolean;
  disabled: boolean;
  actionLabel: string;
  onKeep: () => void;
}) {
  const [downloadFailed, setDownloadFailed] = useState(false);

  function onDownload() {
    setDownloadFailed(false);
    try {
      downloadConflictCopy(filename, side.payload);
      toast.success("Нөөц хувилбарыг татаж эхэллээ");
    } catch {
      setDownloadFailed(true);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card/70 p-4",
        newer ? "border-emerald-500/35" : "border-border"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {label}
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {newer ? (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              Шинэ
            </span>
          ) : null}
          {larger ? (
            <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
              Том
            </span>
          ) : null}
        </div>
      </div>

      <dl className="grid gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">Сүүлд өөрчилсөн</dt>
          <dd className="text-right font-medium text-foreground">
            {formatSyncTime(side.updatedAt)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">Хэмжээ</dt>
          <dd className="text-right font-medium text-foreground">
            {formatBytes(side.sizeBytes)}
          </dd>
        </div>
      </dl>

      <div className="mt-auto flex flex-col gap-2">
        <Button
          type="button"
          variant={newer ? "default" : "secondary"}
          disabled={disabled}
          onClick={onKeep}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {actionLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onDownload}
        >
          <Download className="h-3.5 w-3.5" />
          Энэ хувилбарыг татах
        </Button>
        {downloadFailed && <p role="alert" className="text-xs text-destructive">Хувилбарыг татаж чадсангүй. Дахин оролдоно уу.</p>}
      </div>
    </div>
  );
}
