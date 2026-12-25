import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Check, Coins, Crown, ImageUp, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { goldHeadReport, parseTotal, type GoldHeadEntry } from "./lib/gold-heads";
import { recognizeGoldHeadCount } from "./lib/speedup-ocr";
import { gamingStore, recordGoldHeads, undoGoldHeads } from "./lib/store";

const time = new Intl.DateTimeFormat("mn-MN", { dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE });
const count = new Intl.NumberFormat("en");
const signed = new Intl.NumberFormat("en", { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const gold = "text-amber-800 dark:text-amber-300";

function StockForm() {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function read(image: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setError("");
    setReview(false);
    try {
      const value = parseTotal(await recognizeGoldHeadCount(image, controller.signal));
      if (controller.signal.aborted) return;
      if (value === null) throw new Error();
      setInput(String(value));
      setReview(true);
    } catch {
      if (!controller.signal.aborted) setError("Тоо танигдсангүй. Зөвхөн тоог нь тайрч оруулах эсвэл гараар бичнэ үү.");
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (reading) return;
    const message = recordGoldHeads(input);
    setError(message ?? "");
    if (!message) { setInput(""); setReview(false); }
  }

  return <form onSubmit={submit} className="space-y-2">
    <Label htmlFor="gold-total">Одоогийн нийт тоо</Label>
    <div className="flex flex-wrap gap-2">
      <Input id="gold-total" className="h-11 min-w-24 flex-1" inputMode="numeric" autoComplete="off" placeholder="Жишээ нь 345"
        value={input} aria-invalid={!!error} aria-describedby="gold-help" onChange={event => {
          request.current?.abort();
          setReading(false);
          setInput(event.target.value);
          setReview(false);
          setError("");
        }} />
      <Button type="submit" className="h-11" disabled={reading}><Check />Хадгалах</Button>
    </div>
    <input ref={file} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label="Алтан баримлын зураг"
      onChange={event => {
        const image = event.target.files?.[0];
        event.target.value = "";
        if (image) void read(image);
      }} />
    <Button variant="outline" type="button" className="h-10" onClick={() => file.current?.click()}>
      <ImageUp />{reading ? "Зураг уншиж байна…" : "Зургаас унших"}
    </Button>
    <p id="gold-help" className="text-xs leading-relaxed text-muted-foreground" role="status">
      {review ? "Танигдсан тоог шалгаад хадгална уу." : "Зөвхөн тоо харагдахаар тайрсан зураг сонгоно уу. Зураг төхөөрөмж дээр үлдэнэ."}
    </p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}

function UndoLatest({ entry }: { entry: GoldHeadEntry }) {
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Undo2 />Сүүлийн бүртгэлийг буцаах</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Сүүлийн бүртгэлийг буцаах уу?</DialogTitle>
        <DialogDescription>{time.format(entry.recordedAt)} · {count.format(entry.total)} алтан баримал</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Цуцлах</Button></DialogClose>
        <DialogClose asChild><Button variant="destructive" onClick={() => undoGoldHeads(entry.id)}>Буцаах</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

type Target = ReturnType<typeof goldHeadReport>["fresh"];

function Progress({ target, name }: { target: Target; name: string }) {
  return <div className="space-y-2.5 tabular-nums">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="min-w-0 break-words font-semibold">{name} <span className="font-normal text-muted-foreground">· {target.skills}</span></h3>
      <span className={gold + " font-semibold"}>{target.percent}%</span>
    </div>
    <div role="progressbar" aria-label={name} aria-valuenow={target.percent} aria-valuemin={0} aria-valuemax={100}
      className="h-2.5 overflow-hidden rounded-full bg-muted">
      <div style={{ width: target.percent + "%" }} className="h-full rounded-full bg-amber-500 transition-[width] motion-reduce:transition-none" />
    </div>
    <div className="flex flex-wrap justify-between gap-1.5">
      <span>{target.remaining ? `${target.remaining - target.missing} / ${target.remaining}` : "5/5/5/5"}</span>
      <strong className={target.missing ? "" : "text-teal-700 dark:text-teal-300"}>
        {target.remaining === 0 ? "Expertise" : target.missing ? `${target.missing} дутуу` : `Бэлэн · ${count.format(target.surplus)} үлдэнэ`}
      </strong>
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">
      {target.invested > 0 && `Зарцуулсан ${target.invested} · `}Одоо {target.affordable} удаа ахиулна
      {target.next !== null && ` · Дахин нэг ахиулахад ${target.next} дутуу`}
    </p>
    {target.eta && <p className="text-sm font-medium text-teal-700 dark:text-teal-300">Тооцоолсон огноо · {target.eta} ({target.etaDays} хоног)</p>}
  </div>;
}

export function GoldHeadsPage() {
  const data = useSyncExternalStore(gamingStore.subscribe, gamingStore.get, gamingStore.getServer);
  const storage = useSyncExternalStore(gamingStore.subscribeStorage, gamingStore.getStorage, gamingStore.getServerStorage);
  const report = useMemo(() => goldHeadReport(data), [data]);
  const latest = report.history[0];
  return <div className="space-y-5">
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
      <Card className="gap-4 p-5 sm:p-6">
        <div className="space-y-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Coins className={gold + " size-5"} />Алтан баримал</h2>
          <div aria-live="polite" className="flex flex-wrap items-baseline gap-x-3">
            <strong className={gold + " text-4xl tabular-nums"}>{latest ? count.format(report.total) : "—"}</strong>
            <span className="text-xs text-muted-foreground">{latest ? time.format(latest.recordedAt) : "Нөөцөө бүртгэнэ үү"}</span>
          </div>
          <p className="text-sm text-muted-foreground">{report.daily === null
            ? "Өөр өөр өдөр нөөцөө бүртгэвэл өдрийн дундаж өөрчлөлт харагдана."
            : `${report.days} хоногт ${signed.format(report.net)} · Өдөрт дунджаар ${signed.format(report.daily)}`}</p>
        </div>
        <StockForm />
        {storage.status !== "synced" && <p role="status" className="text-xs text-muted-foreground">
          {storage.status === "conflict" ? "Синк хийхийн тулд хадгалах хувилбараа сонгоно уу."
            : storage.status === "error" || storage.status === "not-configured" ? "Синк хийгдээгүй байна."
            : storage.status === "local-only" ? "Төхөөрөмж дээр хадгалсан." : "Синк хийж байна…"}
        </p>}
      </Card>
      <Card className="gap-4 p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Crown className={gold + " size-5"} />Expertise · 5/5/5/5</h2>
        <Progress name="Шинэ жанжин" target={report.fresh} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {report.milestones.map(({ upgrades, cost, missing }) =>
            <div key={upgrades} className={`rounded-xl border p-3 ${missing ? "bg-muted/30" : "border-amber-500/30 bg-amber-500/10"}`}>
              <div className="text-xs text-muted-foreground">{upgrades} түвшин</div>
              <div className="my-1 text-xl font-semibold tabular-nums">{cost}</div>
              <span className="text-xs">{missing ? `${missing} дутуу` : "Бэлэн"}</span>
            </div>)}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Legendary жанжин дуудсаны дараах ур чадварын өртөг. Тооцоолол нөөц болон жанжны төлөвийг өөрчлөхгүй.</p>
      </Card>
    </div>
    {report.commanders.length > 0 && <Card className="gap-4 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Жанжин бүрийг тусад нь тооцвол</h2>
      <div className="grid gap-3 md:grid-cols-2">{report.commanders.map(target =>
        <div className="min-w-0 rounded-xl border p-4" key={target.id}><Progress target={target} name={target.name} /></div>)}</div>
    </Card>}
    {latest && <Card className="gap-3 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Түүх · Улаанбаатар</h2>
        <UndoLatest key={latest.id} entry={latest} />
      </div>
      <ol className="divide-y tabular-nums">{report.history.map(row =>
        <li key={row.id} className="flex flex-wrap items-baseline gap-3 py-3">
          <time className="mr-auto text-xs text-muted-foreground">{time.format(row.recordedAt)}</time>
          <strong>{count.format(row.total)}</strong>
          <span className="min-w-14 text-right text-sm text-muted-foreground">{row.change === null ? "Эхлэл" : signed.format(row.change)}</span>
        </li>)}</ol>
    </Card>}
  </div>;
}
