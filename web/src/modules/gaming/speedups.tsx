import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Check, ChevronDown, Clock3, ImagePlus, Loader2, Pencil, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { gamingStore } from "./lib/store";
import { removeSpeedupSnapshot, saveSpeedupSnapshot, setSpeedupSnapshotSpending } from "./lib/speedup-store";
import { recognizeSpeedups, validateSpeedupImage } from "./lib/speedup-ocr";
import { parseSpeedupMinutes, PRIMARY_SPEEDUP_TYPES, SECONDARY_SPEEDUP_TYPES, SPEEDUP_TYPES, speedupDuration, type SpeedupAmounts, type SpeedupSnapshot, type SpeedupType } from "./lib/speedups";
import { SpeedupStats } from "./speedup-stats";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";

type Draft = Record<SpeedupType, string>;
const emptyDraft = (): Draft => ({ building: "", research: "", training: "", healing: "", universal: "" });
const snapshotTime = (timestamp: number) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE }).format(timestamp);

function DeleteSnapshot({ snapshot }: { snapshot: SpeedupSnapshot }) {
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="icon" aria-label={`Delete snapshot from ${snapshotTime(snapshot.capturedAt)}`}><Trash2 /></Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Delete this speedup snapshot?</DialogTitle>
        <DialogDescription>This removes the snapshot from {snapshotTime(snapshot.capturedAt)}. The newest remaining snapshot becomes your current amounts.</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
        <DialogClose asChild><Button variant="destructive" onClick={() => removeSpeedupSnapshot(snapshot.id)}>Delete snapshot</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Amounts({ snapshot, previous, prominent = false }: { snapshot?: SpeedupSnapshot; previous?: SpeedupSnapshot; prominent?: boolean }) {
  return <div className="space-y-3">
    {[PRIMARY_SPEEDUP_TYPES, SECONDARY_SPEEDUP_TYPES].map((types, index) => <dl key={index} className={prominent && index === 0 ? "space-y-3" : "divide-y divide-border"}>
      {types.map(({ id, label }) => {
        const minutes = snapshot?.minutes[id];
        const change = minutes !== undefined && previous ? minutes - previous.minutes[id] : 0;
        const highlight = prominent && index === 0;
        return <div key={id} className={highlight ? "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4" : "flex items-center justify-between gap-3 py-3"}>
          <dt className={highlight ? "font-semibold" : "text-sm text-muted-foreground"}>{label}</dt>
          <dd className="text-right">
            <p className={highlight ? "text-xl font-semibold tabular-nums" : "text-sm font-semibold tabular-nums"}>{minutes === undefined ? "—" : speedupDuration(minutes)}</p>
            {minutes !== undefined && <p className="text-xs tabular-nums text-muted-foreground">{minutes.toLocaleString()} min</p>}
            {previous && change !== 0 && <p className="mt-1 text-xs tabular-nums text-muted-foreground">{change > 0 ? "+" : "−"}{Math.abs(change).toLocaleString()} min</p>}
          </dd>
        </div>;
      })}
    </dl>)}
  </div>;
}

export function SpeedupsPage({ active }: { active: boolean }) {
  const data = useSyncExternalStore(gamingStore.subscribe, gamingStore.get, gamingStore.getServer);
  const snapshots = data.speedups ?? [];
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [capturedAt, setCapturedAt] = useState(0);
  const [spending, setSpending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => { controller.current?.abort(); }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const readScreenshot = useCallback(async (file: File, retry = false) => {
    const invalid = validateSpeedupImage(file);
    if (invalid) { setError(invalid); return; }
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setPreview({ file, url: URL.createObjectURL(file) });
    setDraft(emptyDraft());
    if (!retry) {
      setCapturedAt(Date.now());
      setSpending(false);
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const amounts = await recognizeSpeedups(file, request.signal, setProgress);
      if (request.signal.aborted) return;
      setDraft(Object.fromEntries(SPEEDUP_TYPES.map(({ id }) => [id, amounts[id]?.toString() ?? ""])) as Draft);
      const count = SPEEDUP_TYPES.filter(({ id }) => amounts[id] !== undefined).length;
      setMessage(count === 5 ? "Read all five amounts. Review them before saving." : `Read ${count} of 5 amounts. Fill in the missing minutes before saving.`);
      if (!count) setError("No speedup totals found. Crop to the English Speedup Type / Total Duration table and retry, or enter the minutes below.");
    } catch (cause) {
      if (request.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Could not read this screenshot. Try again or enter the minutes below.");
    } finally {
      if (controller.current === request) { controller.current = null; setBusy(false); setProgress(""); }
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const onPaste = (event: ClipboardEvent) => {
      const file = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      event.preventDefault();
      void readScreenshot(file);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [active, readScreenshot]);

  function discard() {
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setProgress("");
    setDraft(null);
    setPreview(null);
    setSpending(false);
    setError("");
    setMessage("");
  }

  function manual() {
    discard();
    setCapturedAt(Date.now());
    setDraft(emptyDraft());
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    const minutes: Partial<SpeedupAmounts> = {};
    for (const { id, label } of SPEEDUP_TYPES) {
      const value = parseSpeedupMinutes(draft[id]);
      if (value === null) { setError(`Enter ${label.toLowerCase()} speedups as a whole number of minutes.`); return; }
      minutes[id] = value;
    }
    const failure = saveSpeedupSnapshot(minutes as SpeedupAmounts, capturedAt, spending);
    if (failure) { setError(failure); return; }
    discard();
    setMessage(spending ? "Spending checkpoint added. Current amounts updated; this change is excluded from gains." : "Snapshot added. Your current amounts are updated.");
  }

  return <div className="space-y-5">
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <Card className="gap-3 p-5 sm:p-6">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Clock3 className="size-5 text-teal-700 dark:text-teal-300" />Current speedups</h2>
          <p className="mt-1 text-xs text-muted-foreground">{snapshots[0] ? `Last recorded ${snapshotTime(snapshots[0].capturedAt)}` : "Save your first snapshot to track your inventory."}</p>
        </div>
        <Amounts snapshot={snapshots[0]} previous={snapshots[1]} prominent />
        <p className="text-xs text-muted-foreground">Each type is tracked separately. Universal is the game’s plain “Speedup” row.</p>
      </Card>
      <Card className="gap-4 p-5 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">Record speedups</h2>
          <p className="mt-1 text-sm text-muted-foreground">Paste a screenshot with Ctrl+V (⌘V on Mac), or upload the Speedup Type / Total Duration table.</p>
        </div>
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-teal-600/30 bg-teal-600/5 p-6 text-center"
          onDragOver={event => { event.preventDefault(); }} onDrop={event => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (file) void readScreenshot(file);
          }}>
          <ImagePlus className="size-8 text-teal-700 dark:text-teal-300" aria-hidden="true" />
          <p className="text-sm">Paste or drop a screenshot here</p>
          <Button variant="outline" onClick={() => fileInput.current?.click()}><Upload />Upload screenshot</Button>
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Speedup screenshot" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void readScreenshot(file);
          }} />
        </div>
        <p className="text-xs text-muted-foreground">Read on this device. Saved amounts, snapshot time and spending flags sync to your account.</p>
        {!draft && <Button variant="ghost" className="self-start" onClick={manual}><Pencil />Enter minutes manually</Button>}
        {busy && <div role="status" className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />{progress || "Reading screenshot…"}<Button variant="ghost" size="sm" className="ml-auto" onClick={discard}>Cancel</Button></div>}
        {preview && <details className="group rounded-lg border border-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 p-3 text-sm [&::-webkit-details-marker]:hidden">Screenshot preview<ChevronDown className="ml-auto size-4 group-open:rotate-180" /></summary>
          <img src={preview.url} alt="Speedup screenshot to review against the detected amounts" className="max-h-80 w-full rounded-b-lg object-contain" />
        </details>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        {draft && !busy && <form onSubmit={save} noValidate className="space-y-4">
          <div>
            <h3 className="font-medium">Review amounts</h3>
            <p className="mt-1 text-xs text-muted-foreground">Minutes only. These replace your current amounts; they are not added to them.</p>
          </div>
          {SPEEDUP_TYPES.map(({ id, label }) => <div key={id} className="space-y-1.5">
            <Label htmlFor={`speedup-${id}`}>{label} minutes</Label>
            <Input id={`speedup-${id}`} inputMode="numeric" autoComplete="off" value={draft[id]} placeholder="Enter minutes" required
              onChange={event => { setDraft(current => current && ({ ...current, [id]: event.target.value })); setError(""); }} />
          </div>)}
          <div className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="speedup-spending">Flag as spending</Label>
              <Switch id="speedup-spending" checked={spending} onCheckedChange={setSpending} aria-describedby="speedup-spending-help" />
            </div>
            <p id="speedup-spending-help" className="mt-2 text-xs text-muted-foreground">Use for a screenshot taken after spending. The change from the previous snapshot is excluded from gains. Future gains start from these amounts. Save a snapshot before spending to keep gains earned since your last upload.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit"><Check />Save snapshot</Button>
            <Button type="button" variant="outline" onClick={discard}><X />Discard</Button>
            {preview && <Button type="button" variant="ghost" onClick={() => void readScreenshot(preview.file, true)}>Retry recognition</Button>}
          </div>
        </form>}
      </Card>
    </div>
    <SpeedupStats snapshots={snapshots} />
    <Card className="gap-3 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Snapshot history</h2>
      {snapshots.length > 0 && <p id="spending-checkpoint-help" className="text-xs text-muted-foreground">Flag a snapshot taken after spending to exclude its change from Net gain and daily gain. Earlier gains stay; future gains count from the new amounts. Remove the flag to count the change again.</p>}
      {snapshots.length ? <ul aria-label="Speedup snapshot history" className="divide-y divide-border">
        {snapshots.map((snapshot, index) => <li key={snapshot.id} className="flex items-start gap-2 py-2">
          <details className="group min-w-0 flex-1">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 rounded-md py-2 text-sm [&::-webkit-details-marker]:hidden">
              <time dateTime={new Date(snapshot.capturedAt).toISOString()}>{snapshotTime(snapshot.capturedAt)}</time>
              {index === 0 && <span className="rounded bg-teal-600/10 px-2 py-0.5 text-xs text-teal-700 dark:text-teal-300">Current</span>}
              {snapshot.spending && <span className="rounded bg-amber-600/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">Spending checkpoint</span>}
              <ChevronDown className="ml-auto size-4 group-open:rotate-180" />
            </summary>
            <Amounts snapshot={snapshot} previous={snapshots[index + 1]} />
            <div className="flex items-center justify-between gap-3 border-t border-border py-3">
              <Label htmlFor={`speedup-spending-${snapshot.id}`}>Flag as spending</Label>
              <Switch id={`speedup-spending-${snapshot.id}`} checked={!!snapshot.spending}
                aria-label={`Flag as spending for snapshot from ${snapshotTime(snapshot.capturedAt)}`} aria-describedby="spending-checkpoint-help"
                onCheckedChange={checked => setSpeedupSnapshotSpending(snapshot.id, checked)} />
            </div>
          </details>
          <DeleteSnapshot snapshot={snapshot} />
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">Your saved screenshots’ amounts will appear here, with changes from the previous snapshot.</p>}
    </Card>
  </div>;
}
