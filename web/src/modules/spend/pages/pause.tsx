import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { PauseSavingsPanel } from "../components/PauseSavingsPanel";
import { ArrowLeft, MessageCircle, PauseCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  clearPauseCheckIns, loadPauseCheckIns, loadPausePreferences, PAUSE_LABEL,
  PAUSE_SECONDS, pauseActions, pauseContact, recordPauseCheckIn, savePausePreferences,
  type PauseAction,
} from "../lib/bet-pause-local";

export function BetPauseLink() {
  return (
    <Button asChild variant="outline" size="lg">
      <Link to="/$module/$" params={{ module: "spend", _splat: "pause" }}>
        <PauseCircle aria-hidden="true" />{PAUSE_LABEL}
      </Link>
    </Button>
  );
}

export function BetPausePage() {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const startsWithSavings = new URLSearchParams(search).get("view") === "savings";
  const [phase, setPhase] = useState<"pause" | "decide" | "support" | "check-in" | "savings">(startsWithSavings ? "savings" : "pause");
  const [savingsSetup, setSavingsSetup] = useState(false);
  const [seconds, setSeconds] = useState(PAUSE_SECONDS);
  const [preferences, setPreferences] = useState({ action: "walk" as PauseAction, contact: "", quiet: false });
  const [contact, setContact] = useState("");
  const [checkIns, setCheckIns] = useState<ReturnType<typeof loadPauseCheckIns>>([]);
  const [saved, setSaved] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const deadline = useRef<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const priorPhase = useRef(phase);

  useEffect(() => {
    if (priorPhase.current === phase) return;
    priorPhase.current = phase;
    heading.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    const settings = loadPausePreferences();
    setPreferences(settings);
    setContact(settings.contact);
    setCheckIns(loadPauseCheckIns());
  }, []);

  useEffect(() => {
    if (phase !== "pause") return;
    deadline.current ??= Date.now() + PAUSE_SECONDS * 1000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil(((deadline.current ?? Date.now()) - Date.now()) / 1000));
      setSeconds(remaining);
      if (remaining === 0) setPhase("decide");
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  function restart() {
    deadline.current = null;
    setSeconds(PAUSE_SECONDS);
    setPhase("pause");
  }

  function checkIn(bet: boolean) {
    const rows = recordPauseCheckIn(bet);
    setStorageError(rows === null);
    if (rows) {
      setCheckIns(rows);
      setSaved(true);
    }
  }

  const number = pauseContact(contact);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="mx-auto grid w-full max-w-xl gap-5 px-4 py-6 sm:py-10">
      <Button asChild variant="ghost" className="w-fit">
        <Link to="/$module" params={{ module: "spend" }}><ArrowLeft aria-hidden="true" />Зарлагын тойм</Link>
      </Button>
      <section className="grid gap-5 rounded-2xl border bg-card p-5 text-card-foreground sm:p-7" aria-labelledby="pause-heading">
        <div className="grid gap-2">
          <h1 id="pause-heading" ref={heading} tabIndex={-1} className="text-2xl font-semibold">{phase === "savings" ? "Хадгаламжид нөөцлөх" : "Түр завсарлая"}</h1>
          {phase === "pause" && <p className="text-muted-foreground">Бооцооны апп эсвэл сайтаа хаагаад түр холдоорой.</p>}
        </div>
        {phase === "pause" && <>
          <p className="text-4xl font-semibold tabular-nums" role="timer" aria-label="Завсарлага дуусах хүртэл">{clock}</p>
          <p>{pauseActions[preferences.action]}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setPhase("decide")}>Үргэлжлүүлэх</Button>
            {preferences.action === "talk" && preferences.contact && (
              <Button asChild variant="outline"><a href={`sms:${preferences.contact}`}><MessageCircle aria-hidden="true" />Мессеж бичих</a></Button>
            )}
          </div>
        </>}
        {phase === "decide" && <div className="grid gap-2">
          <Button onClick={() => setPhase("check-in")}>Мөнгөө өөртөө үлдээх</Button>
          <Button variant="outline" onClick={() => setPhase("savings")}>Хадгаламжид нөөцлөх</Button>
          <Button variant="outline" onClick={() => setPhase("support")}>Бооцоо тавих хүсэл хэвээр байна</Button>
        </div>}
        {phase === "support" && <>
          <p>Танд яг одоо шийдэх шаардлага байхгүй. Дахин түр хүлээж эсвэл итгэдэг хүнтэйгээ холбогдоорой.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={restart}>Дахин завсарлах</Button>
            {preferences.contact && <Button asChild variant="outline"><a href={`sms:${preferences.contact}`}><MessageCircle aria-hidden="true" />Мессеж бичих</a></Button>}
            <Button variant="outline" onClick={() => setPhase("check-in")}>Дуусгах</Button>
          </div>
        </>}
        {phase === "savings" && <PauseSavingsPanel onDone={() => setPhase("check-in")} />}
        {phase === "check-in" && <>
          {saved ? <p role="status">Хариултыг энэ төхөөрөмж дээр хадгаллаа.</p> : <>
            <p>Энэ удаа бодитоор бооцоо тавьсан уу?</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => checkIn(false)}>Үгүй</Button>
              <Button variant="outline" onClick={() => checkIn(true)}>Тийм</Button>
            </div>
            {storageError && <p role="status">Хариултыг хадгалж чадсангүй.</p>}
          </>}
          <Button asChild variant="ghost" className="w-fit">
            <Link to="/$module" params={{ module: "spend" }}>{saved ? "Дуусгах" : "Алгасах"}</Link>
          </Button>
        </>}
      </section>

      <details className="rounded-xl border px-4 py-3">
        <summary className="cursor-pointer font-medium">Завсарлагын тохиргоо</summary>
        <form className="mt-4 grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          const next = { ...preferences, contact: number };
          savePausePreferences(next);
          setPreferences(next);
          setContact(number);
        }}>
          <Label htmlFor="pause-action">Бооцоо тавимаар санагдахад хийх зүйл</Label>
          <select id="pause-action" className="h-9 rounded-md border bg-background px-2 text-sm"
            value={preferences.action} onChange={(event) => setPreferences({ ...preferences, action: event.target.value as PauseAction })}>
            {Object.entries(pauseActions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <Label htmlFor="pause-contact">Итгэдэг хүний утас (заавал биш)</Label>
          <Input id="pause-contact" type="tel" value={contact} maxLength={24} onChange={(event) => setContact(event.target.value)} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={preferences.quiet} onChange={(event) => setPreferences({ ...preferences, quiet: event.target.checked })} />
            Энэ хөтөч дээр шийдээгүй бооцооны сануулгыг нуух
          </label>
          <Button type="submit" variant="outline" className="w-fit" disabled={Boolean(contact.trim() && !number)}>Хадгалах</Button>
        </form>
        <details className="mt-4 border-t pt-3" onToggle={(event) => setSavingsSetup(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-medium">Хадгаламжийн сонголтыг урьдчилан тохируулах</summary>
          {savingsSetup && <div className="mt-3"><PauseSavingsPanel setupOnly /></div>}
        </details>
      </details>
      {checkIns.length > 0 && <details className="rounded-xl border px-4 py-3">
        <summary className="cursor-pointer font-medium">Сүүлийн 14 хоногийн хувийн тэмдэглэл</summary>
        <p className="my-2 text-sm text-muted-foreground">Хариулсан {checkIns.length} удаагаас {checkIns.filter((row) => row.bet).length} удаа бооцоо тавьсан.</p>
        <Button variant="ghost" size="sm" onClick={() => { if (clearPauseCheckIns()) setCheckIns([]); }}>Тэмдэглэл арилгах</Button>
      </details>}
    </div>
  );
}
