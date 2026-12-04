import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DataBoundary } from "@/components/ui/data-loading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { calendarDateInTimeZone } from "@/lib/timezone";
import { deleteReading, parseRegister, saveReading, seriesForDate } from "./lib/readings";
import { electricityStore } from "./lib/store";
import type { MeterReading } from "./lib/types";
import { UsageOverview } from "./usage-overview";
import { BillingOverview } from "./billing-overview";
import { isCycleEnd } from "./lib/cycle-calendar";

type Edit = { seriesId: string; reading: MeterReading };
const registerFormat = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 20 });

export function ElectricityPage() {
  return (
    <div className="space-y-6">
      <header className="life-page-header">
        <div>
          <h1>Цахилгааны хэрэглээ</h1>
          <p className="mt-2 text-muted-foreground">Сар бүрийн 15-ны 21:00 цагт (Улаанбаатар) тоолуурын нийт заалтыг оруулна уу.</p>
        </div>
      </header>
      <DataBoundary source={electricityStore} label="Тоолуурын заалтыг ачаалж байна…">
        <ElectricityTracker />
      </DataBoundary>
    </div>
  );
}

function ElectricityTracker() {
  const data = useSyncExternalStore(electricityStore.subscribe, electricityStore.get, electricityStore.getServer);
  const storage = useSyncExternalStore(electricityStore.subscribeStorage, electricityStore.getStorage, electricityStore.getServerStorage);
  const today = calendarDateInTimeZone();
  const [date, setDate] = useState(today);
  const [register, setRegister] = useState("");
  const [estimate, setEstimate] = useState("");
  const [selectedSeriesId, setSelectedSeriesId] = useState("");
  const [editing, setEditing] = useState<Edit>();
  const [newBaseline, setNewBaseline] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const registerInput = useRef<HTMLInputElement>(null);
  const locked = storage.status === "conflict";
  const syncing = storage.status === "syncing" || storage.status === "loading";
  const selected = data.series.find(series => series.id === (editing?.seriesId ?? selectedSeriesId)) ??
    seriesForDate(data.series, date);
  const duplicate = selected?.readings.find(reading => reading.date === date && reading.id !== editing?.reading.id);
  const canSplit = selected?.readings.some(reading => reading.id !== editing?.reading.id && reading.date <= date);
  const startingSeries = !!canSplit && newBaseline;
  const needsEdit = !!duplicate && !startingSeries;
  const showEstimate = isCycleEnd(date) && !startingSeries && selected?.readings.some(reading => reading.date < date);

  function clearFeedback() {
    setError("");
    setMessage("");
  }

  function resetForm() {
    setEditing(undefined);
    setSelectedSeriesId("");
    setDate(calendarDateInTimeZone());
    setRegister("");
    setEstimate("");
    setNewBaseline(false);
    clearFeedback();
  }

  function edit(reading: MeterReading, seriesId: string) {
    setEditing({ seriesId, reading });
    setDate(reading.date);
    setRegister(String(reading.kwh));
    setEstimate(reading.cycleEstimate === undefined ? "" : String(reading.cycleEstimate));
    setNewBaseline(false);
    clearFeedback();
    registerInput.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    if (locked) return;
    try {
      const kwh = parseRegister(register);
      electricityStore.set(current => saveReading(current, {
        date, kwh, seriesId: editing?.seriesId ?? selected?.id, original: editing?.reading, newBaseline: startingSeries,
        cycleEstimate: showEstimate && estimate.trim() ? parseRegister(estimate) : undefined,
      }, calendarDateInTimeZone()));
      resetForm();
      setMessage(`${date}-ны заалтыг бүртгэлээ.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Заалтыг хадгалж чадсангүй.");
    }
  }

  function remove(reading: MeterReading, seriesId: string) {
    if (locked || !window.confirm(`${reading.date}-ны ${registerFormat.format(reading.kwh)} кВт·ц заалтыг устгах уу?`)) return;
    clearFeedback();
    try {
      electricityStore.set(current => deleteReading(current, seriesId, reading));
      if (editing?.reading.id === reading.id) resetForm();
      setMessage(`${reading.date}-ны заалтыг устгалаа.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Заалтыг устгаж чадсангүй.");
    }
  }

  return (
    <div className="space-y-6">
      <form id="electricity-reading" className="life-surface max-w-2xl scroll-mt-20 space-y-4 p-4 sm:p-6" onSubmit={submit}>
        <h2 className="text-xl font-semibold">{editing ? "Заалт засах" : "Тоолуурын заалт нэмэх"}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="electricity-date">Заалт авсан огноо</Label>
            <Input id="electricity-date" className="h-11" type="date" required max={today} value={date}
              onChange={event => { setDate(event.target.value); setNewBaseline(false); clearFeedback(); }} />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="electricity-register">Тоолуурын нийт заалт (кВт·ц)</Label>
            <Input id="electricity-register" className="h-11" ref={registerInput} inputMode="decimal" required
              value={register} placeholder="1234.5" onChange={event => { setRegister(event.target.value); clearFeedback(); }} />
          </div>
        </div>
        {data.series.length > 1 && !editing && (
          <div className="space-y-2">
            <Label htmlFor="electricity-series">Тоолуурын цуваа</Label>
            <select id="electricity-series" value={selected?.id} className="h-11 max-w-full rounded-lg border border-input bg-background px-2 text-base md:text-sm"
              onChange={event => { setSelectedSeriesId(event.target.value); setNewBaseline(false); clearFeedback(); }}>
              {data.series.map((series, index) => (
                <option key={series.id} value={series.id}>Цуваа {index + 1} · {series.readings[0].date}-аас</option>
              ))}
            </select>
          </div>
        )}
        {canSplit && (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input className="size-4 accent-primary" type="checkbox" checked={newBaseline}
              onChange={event => { setNewBaseline(event.target.checked); clearFeedback(); }} />
            Тоолуур сольсон эсвэл тэглэсэн тул шинэ цуваа эхлүүлэх
          </label>
        )}
        {startingSeries && (
          <p className="text-sm text-muted-foreground">
            Энэ заалт шинэ цувааны суурь болно. Сонгосон цувааны үүнээс хойших заалтууд шинэ цуваанд шилжинэ.
          </p>
        )}
        {showEstimate && (
          <div className="space-y-2">
            <Label htmlFor="electricity-estimate">Хэсэгчилсэн мөчлөгийн бүтэн хэрэглээний тооцоо (кВт·ц, сонголтоор)</Label>
            <Input id="electricity-estimate" className="h-11" inputMode="decimal" value={estimate}
              onChange={event => { setEstimate(event.target.value); clearFeedback(); }} />
          </div>
        )}
        {needsEdit && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-3 text-sm">
            <p>Энэ өдөр {registerFormat.format(duplicate.kwh)} кВт·ц бүртгэгдсэн байна.</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => edit(duplicate, selected.id)}>
              Хадгалсан заалтыг засах
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={locked || needsEdit}>
            {startingSeries ? "Шинэ цувааны суурь хадгалах" : editing ? "Засварыг хадгалах" : "Заалт хадгалах"}
          </Button>
          {editing && <Button type="button" variant="outline" className="min-h-11" onClick={resetForm}>Болих</Button>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm">{message}</p>}
        <div className="flex flex-wrap items-center justify-between gap-x-4 border-t pt-2">
          <p role="status" className="min-w-0 wrap-anywhere text-sm text-muted-foreground">
            {locked ? "Синк хийхийн тулд хадгалах хувилбараа сонгоно уу."
              : syncing ? "Заалтуудыг синк хийж байна…"
              : storage.status === "synced" ? "Заалтуудыг синк хийлээ."
              : storage.error ? `Синк амжилтгүй боллоо. ${storage.error}`
              : storage.status === "not-configured" ? "Үүлэн хадгалалт тохируулаагүй байна."
              : "Заалтууд энэ төхөөрөмжид хадгалагдсан."}
          </p>
          <Button type="button" variant="ghost" className="min-h-11" disabled={locked || syncing}
            onClick={() => void electricityStore.refresh()}>Заалтуудыг шинэчлэх</Button>
        </div>
      </form>

      <BillingOverview data={data} today={today} />
      <UsageOverview data={data} today={today} />

      <section className="life-surface space-y-4 p-4 sm:p-6" aria-labelledby="electricity-history">
        <h2 id="electricity-history" className="text-xl font-semibold">Заалтын түүх</h2>
        {!data.series.length && (
          <p className="text-sm text-muted-foreground">Эхний заалтаа нэмнэ үү. Тэр нь хэрэглээ тооцох суурь болно.</p>
        )}
        {data.series.map((series, index) => ({ series, number: index + 1 })).reverse().map(({ series, number }) => (
          <div key={series.id} className="space-y-2">
            {data.series.length > 1 && <h3 className="text-sm font-medium">Тоолуурын цуваа {number}</h3>}
            <ul className="divide-y rounded-lg border">
              {[...series.readings].reverse().map(reading => (
                <li key={reading.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium tabular-nums"><time dateTime={reading.date}>{reading.date}</time></p>
                    <p className="wrap-anywhere text-sm text-muted-foreground">
                      {registerFormat.format(reading.kwh)} кВт·ц{reading.id === series.readings[0].id && " · Суурь заалт"}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" className="min-h-11" disabled={locked}
                      aria-label={`${reading.date}-ны заалтыг засах`} onClick={() => edit(reading, series.id)}>Засах</Button>
                    <Button type="button" variant="ghost" className="min-h-11" disabled={locked}
                      aria-label={`${reading.date}-ны заалтыг устгах`} onClick={() => remove(reading, series.id)}>Устгах</Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
