import "./fasting.css";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type FormEvent,
} from "react";
import { Link } from "@tanstack/react-router";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import {
  Timer,
  ArrowRight,
  BookOpen,
  History,
  Settings,
  Check,
  Droplets,
  Info,
  Bell,
  ChevronRight,
  CircleStop,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { downloadBlob } from "@/lib/download";
import type { ModulePageProps } from "@/modules/types";
import {
  fastingStore,
  fastingAction,
  anchoredNow,
  clockUncertain,
} from "./lib/store";
import {
  activeSession,
  durationLabel,
  plannedDurationLabel,
  timing,
  historyDate,
  inQuietHours,
  type FastingSession,
  type FastingAction,
  type FastingData,
} from "./lib/types";
import {
  catalog,
  timeline,
  currentGuide,
  endingGuide,
  autophagyGuide,
  type GuideCard,
} from "./lib/content";

const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-elevated)] px-4 py-2 text-sm font-medium transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent-foreground)] disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${button} !border-transparent !bg-primary !text-primary-foreground hover:!bg-primary/80`;
const field =
  "mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--card-elevated)] p-3 text-[var(--foreground)] focus:outline-2 focus:outline-[var(--accent-foreground)]";
function Surface({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`life-surface p-5 sm:p-7 ${className}`}>
      {children}
    </section>
  );
}
function Muted({ children }: { children: ReactNode }) {
  return (
    <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">{children}</p>
  );
}
const dateLabel = (at: string | number) =>
  new Date(at).toLocaleString("mn-MN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
const inputDate = (at: number) => {
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
};
function useNow() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const resume = () => {
      clearInterval(timer);
      if (document.visibilityState === "visible") {
        setNow(anchoredNow());
        timer = setInterval(() => setNow(anchoredNow()), 1000);
      }
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  return now;
}
function Sources({ card }: { card: GuideCard }) {
  return (
    <details className="mt-4 text-xs text-[var(--muted-foreground)]">
      <summary className="min-h-8 cursor-pointer">Эх сурвалж болон орчин нөхцөл</summary>
      <p className="mt-2">
        {card.evidenceNote} Редакцийн хяналт: {card.reviewedOn} · Агуулга v
        {card.contentVersion}.
      </p>
      {card.sourceIds.map((id) => {
        const s = catalog.sources.find((s) => s.id === id)!;
        return (
          <p className="mt-3" key={id}>
            {s.institution}
            {s.publishedOn ? ` · ${s.publishedOn}` : ""}
            <br />
            <a
              className="underline underline-offset-4"
              href={s.url}
              target="_blank"
              rel="noreferrer"
            >
              {s.title} ↗
            </a>
          </p>
        );
      })}
    </details>
  );
}
function Guide({
  card,
  preview = false,
}: {
  card: GuideCard;
  preview?: boolean;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      key={card.id}
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.2 }}
    >
      <p className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[.15em] text-[var(--accent-foreground)]">
        <BookOpen size={15} />
        {preview ? "Унших урьдчилсан хувилбар" : "Таны хамтрагч"}
      </p>
      {card.timeRangeLabel && (
        <p className="mb-2 text-sm font-medium text-[var(--accent-foreground)]">
          {card.timeRangeLabel}
        </p>
      )}
      <h2 className="mb-4 text-2xl font-semibold tracking-tight">
        {card.title}
      </h2>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {card.kind === "fact"
          ? "Шинжлэх ухаан"
          : card.kind === "safety"
            ? "Эмчилгээний зөвлөмж"
            : "Мэдэхэд таатай"}
      </p>
      <p className="text-base leading-relaxed">{card.body}</p>
      {card.highlights && (
        <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed">
          {card.highlights.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      )}
      {card.evidenceRows && (
        <table className="mt-5 w-full text-left text-sm">
          <caption className="mb-3 text-left font-semibold">
            Автофаги: мэдэгдэл, нотлох баримт
          </caption>
          <thead>
            <tr className="border-b border-[var(--border)]">
              <th scope="col" className="py-2 pr-4">
                Мацгийн хугацаа
              </th>
              <th scope="col" className="py-2">
                Хүний нотолгоо
              </th>
            </tr>
          </thead>
          <tbody>
            {card.evidenceRows.map((row) => (
              <tr key={row.duration} className="border-b border-[var(--border)]">
                <th scope="row" className="py-3 pr-4 align-top font-medium">
                  {row.duration}
                </th>
                <td className="py-3 align-top text-[var(--muted-foreground)]">
                  {row.evidence}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="my-5 rounded-2xl bg-[var(--accent-soft)] p-4">
        <p className="mb-1 text-sm font-semibold">Үүнийг туршаарай</p>
        <Muted>{card.tryThis}</Muted>
      </div>
      <p className="mb-1 text-sm font-semibold">Та мэдсэн үү?</p>
      <Muted>{card.fact}</Muted>
      <Sources card={card} />
    </motion.div>
  );
}
function Suitability() {
  const c = catalog.cards.find((c) => c.id === "suitability")!;
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <p className="mb-2 flex items-center gap-2 font-medium">
        <Info size={17} />
        Та эхлэхээс өмнө
      </p>
      <Muted>
        {c.body} {c.tryThis}
      </Muted>
      <p className="mt-2 text-xs text-[var(--muted-foreground)]">
        Зөвхөн устай оройтохыг зөвшөөрдөг. Энэ гарын авлага нь таны асрамжийн зааварчилгааг орлож чадахгүй.
      </p>
      <Sources card={c} />
    </div>
  );
}

type Run = (action: FastingAction) => Promise<void>;
function PlanEditor({
  session,
  run,
  close,
  now,
}: {
  session?: FastingSession;
  run: Run;
  close: () => void;
  now: number;
}) {
  const [amount, setAmount] = useState(
    session
      ? session.plannedDurationSeconds === null
        ? ""
        : String(session.plannedDurationSeconds / 3600)
      : fastingStore.get().settings.defaultDurationSeconds
        ? String(fastingStore.get().settings.defaultDurationSeconds! / 3600)
        : "",
  );
  const [marathon, setMarathon] = useState(
    session?.plannedDurationSeconds === null,
  );
  const [unit, setUnit] = useState("hours");
  const [hours, setHours] = useState("0");
  const [minutes, setMinutes] = useState("0");
  const [start, setStart] = useState(
    session ? inputDate(Date.parse(session.startedAt)) : "",
  );
  const [end, setEnd] = useState(
    session?.endedAt ? inputDate(Date.parse(session.endedAt)) : "",
  );
  const [step, setStep] = useState(false),
    [ack, setAck] = useState(false),
    [extended, setExtended] = useState(false),
    [error, setError] = useState("");
  const [remind, setRemind] = useState(
    fastingStore.get().settings.goalReminder,
  );
  const seconds = marathon
    ? null
    : (Number(amount) * (unit === "days" ? 24 : 1) * 60 +
        Number(hours) * 60 +
        Number(minutes)) *
      60;
  const begin = start ? new Date(start).getTime() : now;
  const valid =
    (seconds === null ||
      (amount !== "" &&
        seconds > 0 &&
        Number.isSafeInteger(seconds) &&
        seconds <= 315360000 &&
        Number(hours) >= 0 &&
        Number(minutes) >= 0)) &&
    Number.isFinite(begin) &&
    begin <= now;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!valid) {
      setError(
        "Эерэг хугацаа эсвэл Марафон болон ирээдүйд биш хүчин төгөлдөр эхлэлийг сонгоно уу.",
      );
      return;
    }
    if (!step) {
      setStep(true);
      return;
    }
    try {
      if (session)
        await run({
          action: "update",
          id: session.id,
          startedAt: new Date(begin).toISOString(),
          plannedDurationSeconds: seconds,
          ...(session.endedAt ? { endedAt: new Date(end).toISOString() } : {}),
        });
      else {
        await run({
          action: "start",
          id: crypto.randomUUID(),
          startedAt: new Date(begin).toISOString(),
          plannedDurationSeconds: seconds,
          startTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        if (!marathon && remind !== fastingStore.get().settings.goalReminder)
          await run({
            action: "settings",
            settings: { ...fastingStore.get().settings, goalReminder: remind },
          });
        localStorage.setItem("life:fasting-suitability", "1");
      }
      close();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Синхронизацийг хүлээгээд байна. Таны бүртгүүлсэн цаг энэ төхөөрөмж дээр хадгалагдаж байна.",
      );
    }
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      {!step ? (
        <>
          <Muted>
            Тогтмол төгсөх цаггүй хугацаа эсвэл Марафон сонгоно уу. Нэг өдөр гэдэг нь 24 цаг өнгөрчээ гэсэн үг юм.
          </Muted>
          <div className="grid grid-cols-4 gap-2">
            {[12, 14, 16, 18].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={
                  !marathon && unit === "hours" && amount === String(n)
                }
                onClick={() => {
                  setMarathon(false);
                  setAmount(String(n));
                  setUnit("hours");
                  setHours("0");
                  setMinutes("0");
                }}
                className={`${button} ${!marathon && unit === "hours" && amount === String(n) ? "!border-border !bg-[var(--accent-soft)]" : ""}`}
              >
                {n}h
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={marathon}
            onClick={() => setMarathon(!marathon)}
            className={`${button} w-full ${marathon ? "!border-border !bg-[var(--accent-soft)]" : ""}`}
          >
            Марафон · хугацаагүй
          </button>
          {!marathon && (
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">
                Үргэлжлэх хугацаа
                <input
                  aria-label="Үргэлжлэх хугацаа"
                  className={field}
                  type="number"
                  min="0"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label className="text-sm">
                Нэгж
                <select
                  aria-label="Нэгж"
                  className={field}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                >
                  <option value="hours">Цаг</option>
                  <option value="days">Хоног</option>
                </select>
              </label>
              <label className="text-sm">
                Нэмэлт цагийн хугацаа
                <input
                  className={field}
                  type="number"
                  min="0"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </label>
              <label className="text-sm">
                Нэмэлт минут
                <input
                  className={field}
                  type="number"
                  min="0"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                />
              </label>
            </div>
          )}
          <label className="block text-sm">
            Сүүлийн калори · одоо эхлэхийн тулд хоосон байлгана уу
            <input
              className={field}
              step="1"
              type="datetime-local"
              max={inputDate(now)}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          {session?.endedAt && (
            <label className="block text-sm">
              Бодит төгсгөл
              <input
                className={field}
                step="1"
                type="datetime-local"
                max={inputDate(now)}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          )}
          {!session && <Suitability />}
        </>
      ) : (
        <>
          <div className="space-y-3 rounded-xl bg-[var(--accent-soft)] p-4">
            <p className="text-xl font-semibold">
              {seconds === null
                ? "Марафон · хугацаагүй"
                : durationLabel(seconds)}
            </p>
            <Muted>
              Эхлэл: {dateLabel(begin)}
              <br />
              {seconds === null
                ? "Тогтмол төгсөх цаг байхгүй"
                : `Зорилгосон төгсгөл: ${dateLabel(begin + seconds * 1000)}`}
            </Muted>
          </div>
          <Muted>
            {marathon
              ? "Та төгсгөлөө бичэх хүртэл өнгөрсөн хугацаа санагдаж байна."
              : "Мацгаа эрт дуусгаж болно. Зорилтот цагт хүрэхэд мацаг автоматаар дуусахгүй."}
          </Muted>
          {!session && (
            <>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={ack}
                  onChange={(e) => setAck(e.target.checked)}
                />
                Би зохистой байдлын удирдамжийг уншсан.
              </label>
              {!marathon && (
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={remind}
                    onChange={(e) => setRemind(e.target.checked)}
                  />
                  Ашигласан төхөөрөмжүүдэд зорилгын сануулга
                </label>
              )}
            </>
          )}
          {seconds !== null && seconds >= 86400 && (
            <div className="rounded-xl border border-amber-500/40 p-4 text-sm">
              <p>
                Урт хугацаагаар оройтох нь эрсдэлтэй байж болно. Урт хугацаагаар оройтохоос өмнө бие даасан клиникийн зөвлөгөө аваарай. Богино хугацаанд оройтох нь аюулгүй эсэх нь баталгаагүй.
              </p>
              <label className="mt-3 flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={extended}
                  onChange={(e) => setExtended(e.target.checked)}
                />
                Удаан мацгийн талаарх мэдээллийг ойлголоо.
              </label>
            </div>
          )}
          <button
            type="button"
            className={button}
            onClick={() => setStep(false)}
          >
            Нарийвчлал руу буцах
          </button>
        </>
      )}
      {valid && !step && (
        <Muted>
          {seconds === null
            ? "Марафон · эцсийн хугацаа тодорхойгүй"
            : `${durationLabel(seconds)} · төлөвлөсөн төгсгөл ${dateLabel(begin + seconds * 1000)}`}
        </Muted>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <button
        className={`${primary} w-full`}
        disabled={
          step &&
          ((!session && !ack) ||
            (seconds !== null && seconds >= 86400 && !extended))
        }
      >
        {step
          ? session
            ? "Засахыг хадгалах"
            : "Мацаг эхлүүлэх"
          : "Төлөвлөгөөгөө хянана уу"}
        <ArrowRight size={16} />
      </button>
    </form>
  );
}
function EndForm({
  session,
  run,
  close,
  now,
}: {
  session: FastingSession;
  run: Run;
  close: () => void;
  now: number;
}) {
  const [end, setEnd] = useState(inputDate(now)),
    [note, setNote] = useState(session.note),
    [error, setError] = useState("");
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await run({
            action: "end",
            id: session.id,
            endedAt: new Date(end).toISOString(),
            note,
          });
          close();
        } catch (e) {
          setError(
            e instanceof Error
              ? e.message
              : "Орон нутагт бүртгэгдсэн төгсгөл; синхронизац хүлээж байна.",
          );
        }
      }}
    >
      <Muted>
        Урьд нь дуусах нь хэвийн үр дүн юм. Та үнэхээр дууссан цагийг тэмдэглэж байгаарай.
      </Muted>
      <label className="block text-sm">
        Бодит төгсгөл
        <input
          required
          className={field}
          step="1"
          type="datetime-local"
          max={inputDate(now)}
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
      <label className="block text-sm">
        Сонголтын тэмдэглэл
        <textarea
          maxLength={10000}
          className={field}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="rounded-xl bg-[var(--accent-soft)] p-4">
        <Muted>
          {
            endingGuide(
              (new Date(end).getTime() - Date.parse(session.startedAt)) / 1000,
            ).body
          }{" "}
          {
            endingGuide(
              (new Date(end).getTime() - Date.parse(session.startedAt)) / 1000,
            ).tryThis
          }
        </Muted>
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <button className={`${primary} w-full`}>Мацаг дуусгаж бүртгэх</button>
    </form>
  );
}
function CheckInForm({
  session,
  run,
  close,
  now,
}: {
  session: FastingSession;
  run: Run;
  close: () => void;
  now: number;
}) {
  const [hunger, setHunger] = useState(""),
    [energy, setEnergy] = useState(""),
    [mood, setMood] = useState(""),
    [error, setError] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await run({
            action: "check-in",
            id: session.id,
            checkIn: {
              id: crypto.randomUUID(),
              at: new Date(now).toISOString(),
              ...(hunger ? { hunger: Number(hunger) } : {}),
              ...(energy ? { energy: Number(energy) } : {}),
              ...(mood ? { mood } : {}),
            },
          });
          close();
        } catch (e) {
          setError(String(e));
        }
      }}
    >
      <Muted>
        Бүх зүйл сонголттой байдаг. Эдгээр ажиглалтууд нь таны өөрийн сэтгэцэд зориулагдсан.
      </Muted>
      {[
        ["Hunger", hunger, setHunger],
        ["Energy", energy, setEnergy],
      ].map(([label, value, set]) => (
        <label className="block text-sm" key={String(label)}>
          {String(label)}
          <select
            className={field}
            value={String(value)}
            onChange={(e) => (set as (v: string) => void)(e.target.value)}
          >
            <option value="">Алгасах</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} · {n === 1 ? "бага" : n === 5 ? "өндөр" : ""}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="block text-sm">
        Сэтгэл санаа
        <select
          className={field}
          value={mood}
          onChange={(e) => setMood(e.target.value)}
        >
          <option value="">Алгасах</option>
          {["Settled", "Okay", "Low", "I don't feel well"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      {mood === "I don't feel well" && (
        <div className="space-y-3 rounded-xl border border-amber-500/40 p-4">
          <Muted>{catalog.cards.find((c) => c.id === "unwell")!.tryThis}</Muted>
          <button
            type="button"
            className={primary}
            onClick={async () => {
              try {
                await run({
                  action: "end",
                  id: session.id,
                  endedAt: new Date(now).toISOString(),
                });
                close();
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            Одоо дуусгах
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <button className={primary}>Бүртгэлийг хадгалах</button>
    </form>
  );
}
function NoteForm({
  session,
  run,
  close,
}: {
  session: FastingSession;
  run: Run;
  close: () => void;
}) {
  const [note, setNote] = useState(session.note),
    [error, setError] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await run({ action: "note", id: session.id, note });
          close();
        } catch (e) {
          setError(String(e));
        }
      }}
    >
      <label className="block">
        Таны тэмдэглэл
        <textarea
          maxLength={10000}
          rows={5}
          className={field}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className={primary}>Санах тэмдэглэл</button>
    </form>
  );
}

function HistoryCalendar({ sessions }: { sessions: FastingSession[] }) {
  const [month, setMonth] = useState(() =>
    (sessions[0] ? historyDate(sessions[0]) : "2026-10-01").slice(0, 7),
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [year, number] = month.split("-").map(Number),
    first = new Date(Date.UTC(year, number - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7,
    days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  function move(delta: number) {
    setMonth(
      new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7),
    );
    setSelected(null);
  }
  const totals = new Map<string, number>();
  for (const s of sessions) {
    const date = historyDate(s);
    totals.set(date, (totals.get(date) ?? 0) + timing(s, 0).elapsed);
  }
  return (
    <Surface>
      <div className="mb-5 flex items-center justify-between gap-3">
        <button
          className={button}
          aria-label="Өмнөх сар"
          onClick={() => move(-1)}
        >
          ←
        </button>
        <h3 className="text-lg font-semibold">
          {first.toLocaleDateString("mn-MN", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}
        </h3>
        <button
          className={button}
          aria-label="Дараа сар"
          onClick={() => move(1)}
        >
          →
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
          <span
            key={day}
            className="py-2 text-center text-xs text-[var(--muted-foreground)]"
          >
            {day}
          </span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span key={`pad-${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, "0")}`,
            total = totals.get(date);
          return (
            <button
              key={date}
              aria-label={`${date}${total ? ` · ${durationLabel(total)} бүртгэгдсэн` : " · ямар ч сеанс байхгүй"}`}
              aria-pressed={date === selected}
              onClick={() => setSelected(date)}
              className={`flex min-h-16 flex-col items-center justify-center rounded-lg border text-sm sm:min-h-20 ${total ? "border-border bg-[var(--accent-soft)]" : "border-[var(--border)]"} ${date === selected ? "ring-2 ring-ring" : ""}`}
            >
              <span>{i + 1}</span>
              {total !== undefined && (
                <span className="mt-1 text-[10px] font-mono text-[var(--accent-foreground)] sm:text-xs">
                  {Math.round(total / 360) / 10}h
                </span>
              )}
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="mt-5 space-y-3" aria-live="polite">
          <p className="text-sm font-medium">{selected}</p>
          {sessions
            .filter((s) => historyDate(s) === selected)
            .map((s) => (
              <p key={s.id} className="text-sm text-[var(--muted-foreground)]">
                {durationLabel(timing(s, 0).elapsed)} · {s.startTimeZone}
                {s.note ? ` · ${s.note}` : ""}
              </p>
            ))}
          {!totals.has(selected) && (
            <Muted>Энэ өдөр ямар ч бичлэгт ороогүй.</Muted>
          )}
        </div>
      )}
    </Surface>
  );
}

function FastingHistory({
  data,
  run,
  onEdit,
  onNote,
}: {
  data: FastingData;
  run: Run;
  onEdit: (s: FastingSession) => void;
  onNote: (s: FastingSession) => void;
}) {
  const [view, setView] = useState("list"),
    [undo, setUndo] = useState<string | null>(null);
  const [exportError, setExportError] = useState(false);

  function exportHistory() {
    setExportError(false);
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      downloadBlob(blob, "fasting-history.json");
      toast.success("Мацгийн түүхийг татаж эхэллээ");
    } catch {
      setExportError(true);
    }
  }

  const sessions = data.sessions
    .filter((s) => !s.deletedAt && s.endedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const weeks = new Map<string, number>();
  sessions.forEach((s) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: s.startTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(s.startedAt));
    const get = (k: string) => parts.find((p) => p.type === k)!.value;
    const day = new Date(
      `${get("year")}-${get("month")}-${get("day")}T00:00:00Z`,
    );
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    const key = day.toISOString().slice(0, 10);
    weeks.set(
      key,
      (weeks.get(key) ?? 0) +
        (Date.parse(s.endedAt!) - Date.parse(s.startedAt)) / 1000,
    );
  });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Таны бүртгүүлсэн цаг</h2>
          <Muted>
            Анхны цагийн бүс дэх эхлэх өдрийн дагуу бүлэглэглэгдсэн. Шударга бүртгэл бүр чухал.
          </Muted>
        </div>
        <div className="flex gap-2">
          {["list", "calendar"].map((v) => (
            <button
              key={v}
              className={button}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {v}
            </button>
          ))}
          <button type="button" className={button} onClick={exportHistory}>
            Экспортлох
          </button>
        </div>
      </div>
      {exportError && <p role="alert" className="text-sm text-destructive">Мацгийн түүхийг татаж чадсангүй. Дахин оролдоно уу.</p>}
      {undo && (
        <div
          className="flex items-center justify-between rounded-xl bg-[var(--accent-soft)] p-4"
          role="status"
        >
          Сесс устгагдсан
          <button
            className={button}
            onClick={() => {
              const id = undo;
              setUndo(null);
              void run({ action: "restore", id }).catch(() => {});
            }}
          >
            Асууруулах
          </button>
        </div>
      )}
      {view === "calendar" && sessions.length > 0 && (
        <HistoryCalendar sessions={sessions} />
      )}
      {!sessions.length ? (
        <Surface>
          <p className="text-xl font-medium">Шинэ хуудас</p>
          <Muted>
            Та төгсгөл бичсэний дараа таны сеансууд энд гарч ирнэ.
          </Muted>
        </Surface>
      ) : (
        <div
          className={
            view === "calendar"
              ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
              : "space-y-4"
          }
        >
          {sessions.map((s) => (
            <Surface key={s.id}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {historyDate(s)} · {s.startTimeZone}
                  </p>
                  <h3 className="my-2 text-2xl font-mono">
                    {durationLabel(timing(s, 0).elapsed)}
                  </h3>
                  <Muted>
                    Шуурхай бичлэг ·{" "}
                    {plannedDurationLabel(s.plannedDurationSeconds)}
                    <br />
                    {dateLabel(s.startedAt)} → {dateLabel(s.endedAt!)}
                  </Muted>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className={button} onClick={() => onEdit(s)}>
                    Засварлах цаг
                  </button>
                  <button className={button} onClick={() => onNote(s)}>
                    Тэмдэглэл
                  </button>
                  <button
                    className={button}
                    onClick={() => {
                      setUndo(s.id);
                      void run({ action: "delete", id: s.id }).catch(() => {});
                    }}
                  >
                    Устгах
                  </button>
                </div>
              </div>
              {s.note && (
                <p className="mt-4 whitespace-pre-wrap text-sm">{s.note}</p>
              )}
              {s.checkIns.length > 0 && (
                <details className="mt-3 text-sm text-[var(--muted-foreground)]">
                  <summary className="cursor-pointer">
                    {s.checkIns.length} явцын тэмдэглэл
                  </summary>
                  {s.checkIns.map((c) => (
                    <p className="mt-2" key={c.id}>
                      {dateLabel(c.at)} ·{" "}
                      {c.hunger ? `өлсгөлөн ${c.hunger}/5 · ` : ""}
                      {c.energy ? `Эрчим хүч ${c.energy}/5 · ` : ""}
                      {c.mood}
                    </p>
                  ))}
                </details>
              )}
            </Surface>
          ))}
        </div>
      )}
      {weeks.size > 0 && (
        <Surface>
          <h3 className="mb-4 font-semibold">Долоо хоногийн хугацаа</h3>
          <div className="space-y-3">
            {[...weeks]
              .sort((a, b) => b[0].localeCompare(a[0]))
              .slice(0, 12)
              .map(([week, seconds]) => (
                <div
                  key={week}
                  className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-sm"
                >
                  <span>{week}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-[var(--accent-soft)]">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${Math.min(100, (seconds / Math.max(...weeks.values())) * 100)}%`,
                      }}
                    />
                  </div>
                  <span className="font-mono">{durationLabel(seconds)}</span>
                </div>
              ))}
          </div>
          <p className="mt-4 text-xs text-[var(--muted-foreground)]">
            Тодорхой хугацааны зэрэглэл эсвэл цувралгүйгээр бүртгэгдсэн цагийн үзэл баримтлал.
          </p>
        </Surface>
      )}
    </div>
  );
}
function FastingSettingsPage({ data, run }: { data: FastingData; run: Run }) {
  const [prefs, setPrefs] = useState(data.settings),
    [saved, setSaved] = useState(""),
    [device, setDevice] = useState(false),
    [plan, setPlan] = useState("");
  useEffect(() => {
    setDevice(localStorage.getItem("life:fasting-remind-device") !== "off");
  }, []);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Surface>
        <h2 className="mb-5 text-xl font-semibold">Хамтарсан сонголтууд</h2>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await run({ action: "settings", settings: prefs });
              setSaved("Preferences saved.");
            } catch (e) {
              setSaved(String(e));
            }
          }}
        >
          {(
            [
              ["goalReminder", "Goal time"],
              ["milestoneReminders", "Educational checkpoints"],
              ["checkInReminders", "Optional check-in every 4 hours"],
              ["lockScreenDetails", "Detailed lock-screen wording"],
            ] as const
          ).map(([key, label]) => (
            <label
              className="flex min-h-11 items-center gap-3 text-sm"
              key={key}
            >
              <input
                type="checkbox"
                checked={prefs[key]}
                onChange={(e) =>
                  setPrefs({ ...prefs, [key]: e.target.checked })
                }
              />
              {label}
            </label>
          ))}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              Энх тайван
              <input
                className={field}
                type="time"
                required
                value={prefs.quietStart}
                onChange={(e) =>
                  setPrefs({ ...prefs, quietStart: e.target.value })
                }
              />
            </label>
            <label className="text-sm">
              Хэсэг хүртэл
              <input
                className={field}
                type="time"
                required
                value={prefs.quietEnd}
                onChange={(e) =>
                  setPrefs({ ...prefs, quietEnd: e.target.value })
                }
              />
            </label>
          </div>
          <label className="block text-sm">
            Урьдчилсан хугацаа цагт · сонголттой
            <input
              className={field}
              type="number"
              min="0.0167"
              step="any"
              value={
                prefs.defaultDurationSeconds === null
                  ? ""
                  : prefs.defaultDurationSeconds / 3600
              }
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  defaultDurationSeconds: e.target.value
                    ? Math.round(Number(e.target.value) * 3600)
                    : null,
                })
              }
            />
          </label>
          <button className={primary}>Тохиргоо хадгалах</button>
          <p role="status" className="text-sm">
            {saved}
          </p>
        </form>
      </Surface>
      <div className="space-y-6">
        <Surface>
          <h2 className="mb-4 text-xl font-semibold">Энэ төхөөрөмж дээр</h2>
          <label className="mb-3 flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={device}
              onChange={(e) => {
                setDevice(e.target.checked);
                localStorage.setItem(
                  "life:fasting-remind-device",
                  e.target.checked ? "on" : "off",
                );
              }}
            />
            Энэ хөтөч дээр сануулаарай
          </label>
          <Muted>
            Энэ хуудас нээлттэй байх үед хуудасны дотоод сэрэмжлүүлэг ажилладаг. Хаалттай хөтөч найдвартай мэдэгдэж чадахгүй. Windows сав болон Android мэдэгдэл нь тусдаа төхөөрөмжийн хяналттай байдаг. Ажиллагдсан төхөөрөмжүүд тус бүр нэг удаа мэдэгдэж болно.
          </Muted>
        </Surface>
        <Surface>
          <h2 className="mb-3 text-xl font-semibold">Санаалт хийх төлөвлөгөө</h2>
          <Muted>Энэ нь хэзээ ч автоматаар орогнол эхлүүлэхгүй.</Muted>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const at = new Date(plan).toISOString();
                if (Date.parse(at) <= Date.now())
                  throw new Error("Ирээдүйн сануулга сонгоно уу.");
                await run({
                  action: "plan",
                  reminder: { id: crypto.randomUUID(), at },
                });
                setSaved("Reminder saved.");
              } catch (e) {
                setSaved(String(e));
              }
            }}
          >
            <label className="block text-sm">
              Өдрийн болон цаг
              <input
                step="1"
                type="datetime-local"
                required
                className={field}
                value={plan}
                onChange={(e) => setPlan(e.target.value)}
              />
            </label>
            <button className={`${button} mt-3`}>Сануулга хадгалах</button>
          </form>
          {data.futureReminder && (
            <p className="mt-3 text-sm">
              Зорилготой: {dateLabel(data.futureReminder.at)}{" "}
              <button
                className={button}
                onClick={() => {
                  void run({ action: "plan", reminder: null }).catch(() => {});
                }}
              >
                Цуцлах
              </button>
            </p>
          )}
        </Surface>
        <Surface>
          <h2 className="mb-3 text-xl font-semibold">Таны хувийн бүртгэл</h2>
          <Muted>
            Эмнэлгийн профайлыг цуглуулдаггүй. Захидал, бүртгэл таны баталгаажуулсан баримт бичигт үлддэг. Түүхээ экспортлох эсвэл Түүх дэх дараалсан сеансуудыг устгах. Тасалбарууд нь төхөөрөмжүүд хооронд синхронжуулагддаг.
          </Muted>
        </Surface>
      </div>
    </div>
  );
}

export function FastingPage({ segments }: ModulePageProps) {
  const data = useSyncExternalStore(
    fastingStore.subscribe,
    fastingStore.get,
    fastingStore.getServer,
  );
  const storage = useSyncExternalStore(
    fastingStore.subscribeStorage,
    fastingStore.getStorage,
    fastingStore.getServerStorage,
  );
  const now = useNow(),
    active = activeSession(data),
    reduced = useReducedMotion();
  const [modal, setModal] = useState<
      "plan" | "edit" | "end" | "check" | "note" | null
    >(null),
    [selected, setSelected] = useState<string | null>(null),
    [editing, setEditing] = useState<FastingSession | undefined>(),
    [message, setMessage] = useState(""),
    [recorded, setRecorded] = useState<{ id: string; endedAt: string } | null>(
      null,
    );
  useEffect(() => {
    try {
      setRecorded(
        JSON.parse(localStorage.getItem("life:fasting-recorded-end") ?? "null"),
      );
    } catch {}
  }, [storage.status]);
  const tab = segments[0] ?? "timer";
  const latest = data.sessions
    .filter((s) => !s.deletedAt && s.endedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const state = active && now !== null ? timing(active, now) : null,
    reading = currentGuide(state?.elapsed ?? 0),
    unwell =
      active?.checkIns.reduce<(typeof active.checkIns)[number] | undefined>(
        (last, c) =>
          !last || Date.parse(c.at) > Date.parse(last.at) ? c : last,
        undefined,
      )?.mood === "I don't feel well",
    current = unwell ? catalog.cards.find((c) => c.id === "unwell")! : reading,
    preview = selected
      ? catalog.cards.find((c) => c.id === selected)!
      : current;
  async function run(action: FastingAction) {
    try {
      await fastingAction(action);
      setMessage(
        action.action === "end"
          ? "Мацгийг бүртгэлээ."
          : "Хадгаллаа.",
      );
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : "Энэ төхөөрөмж дээр хадгалагдсан · синхронизацийг хүлээж байна.",
      );
      throw e;
    }
  }
  // Presentation ticks never read or write storage; only currently relevant alerts are considered.
  useEffect(() => {
    if (
      now === null ||
      storage.status !== "synced" ||
      clockUncertain() ||
      localStorage.getItem("life:fasting-remind-device") === "off"
    )
      return;
    const candidates: { key: string; at: number; text: string }[] = [];
    if (active && state && !active.remindersMuted) {
      const signature = `${active.startedAt}:${active.plannedDurationSeconds}`;
      if (data.settings.goalReminder && state.plannedEnd !== null)
        candidates.push({
          key: `${active.id}:goal:${signature}`,
          at: state.plannedEnd,
          text: "Таны төлөвлөсөн цаг энд байна. Та бэлэн бол жинхэнэ төгсгөлөө бичээрэй.",
        });
      if (data.settings.milestoneReminders) {
        const c = currentGuide(state.elapsed);
        if (c.deliveryCheckpointMinutes > 0)
          candidates.push({
            key: `${active.id}:${c.id}:${signature}`,
            at:
              Date.parse(active.startedAt) +
              c.deliveryCheckpointMinutes * 60000,
            text: "Таны хамтрагчдаа унших хяналтын цэг байдаг.",
          });
      }
      if (data.settings.checkInReminders) {
        const checkpoint = Math.floor(state.elapsed / 14400);
        if (checkpoint > 0)
          candidates.push({
            key: `${active.id}:check-${checkpoint}:${signature}`,
            at: Date.parse(active.startedAt) + checkpoint * 14400000,
            text: "Хэрэв та хүсвэл бүртгүүлэх нэг мөч.",
          });
      }
    }
    if (data.futureReminder)
      candidates.push({
        key: `planned:${data.futureReminder.id}`,
        at: Date.parse(data.futureReminder.at),
        text: "Таны төлөвлөсөн сануулга энд байна. Сесс эхлэх эсэхийг шийдээрэй.",
      });
    let ledger: string[] = [];
    try {
      ledger = JSON.parse(
        localStorage.getItem("life:fasting-alert-ledger") ?? "[]",
      );
    } catch {}
    let changed = false;
    for (const c of candidates) {
      if (c.at > now || ledger.includes(c.key)) continue;
      ledger.push(c.key);
      changed = true;
      if (
        now - c.at < 60000 &&
        (!active ||
          c.key.startsWith("planned:") ||
          c.at >= Date.parse(active.createdAt)) &&
        !inQuietHours(now, data.settings)
      )
        setMessage(c.text);
    }
    if (changed)
      localStorage.setItem(
        "life:fasting-alert-ledger",
        JSON.stringify(ledger.slice(-2000)),
      );
  }, [
    now,
    active,
    state?.goalReached,
    current.id,
    data.settings,
    data.futureReminder,
    storage.status,
  ]);
  const session = editing ?? active;
  return (
    <div className="fasting-module mx-auto max-w-7xl space-y-7 rounded-3xl bg-[var(--background)] p-4 pb-10 sm:p-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[.24em] text-[var(--accent-foreground)]">
            МАЦГИЙН БҮРТГЭЛ
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Мацаг
          </h1>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            Мацгийн хугацаа, явц, түүх.
          </p>
        </div>
        <span className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
          <span
            className={`h-2 w-2 rounded-full ${storage.status === "synced" ? "bg-emerald-500" : "bg-amber-500"}`}
          />
          {storage.status === "synced"
            ? "Таны төхөөрөмжүүдээр нийлүүлнэ"
            : `${storage.status} · өөрчлөлтүүд хүлээгдэж байж магадгүй`}
        </span>
      </header>
      <nav
        aria-label="Мацаг"
        className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-4"
      >
        {(
          [
            ["timer", "Your fast", Timer],
            ["history", "History", History],
            ["learn", "Learn", BookOpen],
            ["settings", "Settings", Settings],
          ] as const
        ).map(([id, label, Icon]) => (
          <Link
            key={id}
            to={id === "timer" ? "/$module" : "/$module/$"}
            params={
              id === "timer"
                ? { module: "fasting" }
                : { module: "fasting", _splat: id }
            }
            className={`${button} ${tab === id ? "!border-border !bg-[var(--accent-soft)] text-[var(--accent-foreground)]" : ""}`}
            aria-current={tab === id ? "page" : undefined}
          >
            <Icon size={16} />
            {label}
          </Link>
        ))}
      </nav>
      {message && (
        <div
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--accent-soft)] p-4 text-sm"
          role="status"
        >
          {message}
          <button className={button} onClick={() => setMessage("")}>
            Хаах
          </button>
        </div>
      )}
      {storage.status !== "synced" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 p-4 text-sm">
          <span>
            {storage.error ??
              "Синхронжуулалт хүлээгдэж байна. Таны таймер болон бүртгэгдсэн цаг бэлэн хэвээр байна."}
          </span>
          <button
            className={button}
            onClick={() => {
              void fastingStore.refresh();
            }}
          >
            Синк дахин хийх
          </button>
        </div>
      )}
      {now !== null && clockUncertain() && (
        <p role="alert" className="text-sm text-amber-600">
          Таны төхөөрөмжийн цаг өөрчлөгдсөн. Уурхайн мэдээлэлд найдахын өмнө цагийн суулгацыг баталгаажуулахын тулд дахин холбогдоорой.
        </p>
      )}
      {unwell && active && (
        <div className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
          <p className="text-sm">
            {catalog.cards.find((c) => c.id === "unwell")!.tryThis}
          </p>
          <button
            className={primary}
            onClick={() => {
              void run({
                action: "end",
                id: active.id,
                endedAt: new Date(anchoredNow()).toISOString(),
              }).catch(() => {});
            }}
          >
            Одоо дуусгах
          </button>
        </div>
      )}
      {recorded && active?.id === recorded.id && active.endedAt === null && (
        <Surface>
          <p className="mb-3 text-sm">
            Таны бичүүлсэн төгсгөл одоо ч бэлэн байна:{" "}
            {dateLabel(recorded.endedAt)}. Синхронизацийг шийдсний дараа одоогийн үүлэнгийн сеанст хэрэглэнэ.
          </p>
          <button
            className={button}
            onClick={() => {
              void run({
                action: "end",
                id: recorded.id,
                endedAt: recorded.endedAt,
              }).catch(() => {});
            }}
          >
            Миний бичүүлсэн төгсгөлөө энэ сеансанд хэрэглэнэ үү
          </button>
        </Surface>
      )}
      {tab === "timer" && !active && latest && (
        <Surface>
          <p className="mb-2 text-xs uppercase tracking-wider text-[var(--accent-foreground)]">
            СҮҮЛИЙН МАЦАГ
          </p>
          <h2 className="text-xl font-semibold">Шуурхай бичлэг</h2>
          <p className="my-3 font-mono text-3xl">
            {durationLabel(timing(latest, 0).elapsed)}
          </p>
          <Muted>
            {plannedDurationLabel(latest.plannedDurationSeconds)} ·{" "}
            {dateLabel(latest.startedAt)} → {dateLabel(latest.endedAt!)}
          </Muted>
          {latest.note && (
            <p className="mt-3 whitespace-pre-wrap text-sm">{latest.note}</p>
          )}
          <button
            className={`${button} mt-4`}
            onClick={() => {
              setEditing(undefined);
              setModal("plan");
            }}
          >
            Өөр нэг сеансыг төлөвлө
          </button>
        </Surface>
      )}
      {tab === "history" ? (
        <FastingHistory
          data={data}
          run={run}
          onEdit={(s) => {
            setEditing(s);
            setModal("edit");
          }}
          onNote={(s) => {
            setEditing(s);
            setModal("note");
          }}
        />
      ) : tab === "learn" ? (
        <div className="space-y-7">
          <div>
            <h2 className="text-2xl font-semibold">Бага зэрэг ойлголт</h2>
            <Muted>
              Шатахууны хэрэглээ, кетонууд болон эсийн дахин боловсруулалтыг таны өдөр тутмын эх үүсвэр, практик зөвлөмжүүдээр судална уу.
            </Muted>
          </div>
          {[...new Set(catalog.cards.map((c) => c.scope))].map((topic) => (
            <section key={topic}>
              <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-[var(--accent-foreground)]">
                {topic}
              </h3>
              <div className="grid gap-4 md:grid-cols-2">
                {catalog.cards
                  .filter((c) => c.scope === topic)
                  .map((c) => (
                    <Surface key={c.id}>
                      <Guide card={c} />
                    </Surface>
                  ))}
              </div>
            </section>
          ))}
        </div>
      ) : tab === "settings" ? (
        <FastingSettingsPage
          key={data.settings.quietStart + data.settings.quietEnd}
          data={data}
          run={run}
        />
      ) : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-[1.05fr_1fr]">
            <Surface className="relative overflow-hidden text-center">
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span className="flex items-center gap-2">
                  <Timer size={15} />
                  {active ? "ОДООГИЙН МАЦАГ" : "МАЦГИЙН ТӨЛӨВЛӨГӨӨ"}
                </span>
                <Droplets size={16} />
              </div>
              <div className="relative mx-auto my-7 flex aspect-square w-full max-w-[340px] items-center justify-center">
                <svg
                  className="absolute inset-0 h-full w-full -rotate-90"
                  viewBox="0 0 240 240"
                  aria-hidden="true"
                >
                  <circle
                    cx="120"
                    cy="120"
                    r="106"
                    fill="none"
                    stroke="var(--accent-soft)"
                    strokeWidth="5"
                  />
                  <motion.circle
                    cx="120"
                    cy="120"
                    r="106"
                    fill="none"
                    stroke="var(--accent-foreground)"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={666.018}
                    strokeDashoffset={666.018 * (1 - (state?.progress ?? 0))}
                    initial={false}
                    animate={{
                      strokeDashoffset: 666.018 * (1 - (state?.progress ?? 0)),
                    }}
                    transition={{ duration: reduced ? 0 : 0.3 }}
                  />
                </svg>
                <div className="px-6">
                  <p className="mb-3 text-xs uppercase tracking-[.2em] text-[var(--muted-foreground)]">
                    {active ? "Өдсөн хугацаа" : "МАЦАГ ЭХЛҮҮЛЭХ"}
                  </p>
                  <p
                    className="font-mono text-4xl font-medium tracking-tight sm:text-5xl"
                    aria-label="Өнгөрсөн мацгийн хугацаа"
                    aria-live="off"
                  >
                    {active
                      ? state
                        ? durationLabel(state.elapsed)
                        : "—"
                      : "Таны мацаг"}
                  </p>
                  <p className="mt-4 text-sm text-[var(--muted-foreground)]">
                    {active?.plannedDurationSeconds === null
                      ? "Марафон · хугацаагүй"
                      : state?.goalReached
                        ? "Зорилготой цаг хүрсэн"
                        : active
                          ? `${durationLabel(state?.remaining ?? 0)} үлдсэн`
                          : "Таны төлөвлөгөөнд нийцсэн цагийг сонгоорой."}
                  </p>
                </div>
              </div>
              {active ? (
                <>
                  <div className="mb-6 grid grid-cols-2 gap-4 text-left">
                    <div>
                      <p className="mb-1 text-xs uppercase tracking-wide text-[var(--muted-foreground)]">
                        Эхэлсэн
                      </p>
                      <p className="text-sm">
                        {now === null ? "—" : dateLabel(active.startedAt)}
                      </p>
                    </div>
                    <div>
                      <p className="mb-1 text-xs uppercase tracking-wide text-[var(--muted-foreground)]">
                        {active.plannedDurationSeconds === null
                          ? "Марафон"
                          : `Сонгосон төгсгөл · ${durationLabel(active.plannedDurationSeconds)}`}
                      </p>
                      <p className="text-sm">
                        {active.plannedDurationSeconds === null
                          ? "Та оройгоо дуусгасан бүрт"
                          : state?.plannedEnd != null
                            ? dateLabel(state.plannedEnd)
                            : "—"}
                      </p>
                    </div>
                  </div>
                  {state?.goalReached &&
                    active.plannedDurationSeconds !== null && (
                      <p className="mb-4 text-sm text-[var(--accent-foreground)]">
                        Зорилгосон хугацаа өнгөрчээ:{" "}
                        {durationLabel(
                          state.elapsed - active.plannedDurationSeconds,
                        )}
                        . Өөрийн жинхэнэ төгсгөлөө бичээрэй.
                      </p>
                    )}
                  <button
                    className={`${primary} w-full`}
                    data-fasting-primary
                    onClick={() => {
                      setEditing(active);
                      setModal("end");
                    }}
                  >
                    <CircleStop size={17} />
                    Мацаг дуусгах
                  </button>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button
                      className={button}
                      onClick={() => {
                        setEditing(undefined);
                        setModal("check");
                      }}
                    >
                      Бүртгэл хийх
                    </button>
                    <button
                      className={button}
                      onClick={() => {
                        setEditing(undefined);
                        setModal("edit");
                      }}
                    >
                      Засварлах төлөвлөгөө
                    </button>
                    <button
                      className={button}
                      onClick={() => {
                        setEditing(undefined);
                        setModal("note");
                      }}
                    >
                      Тэмдэглэл
                    </button>
                    <button
                      className={button}
                      onClick={() => {
                        void run({
                          action: "update",
                          id: active.id,
                          remindersMuted: !active.remindersMuted,
                        }).catch(() => {});
                      }}
                    >
                      <Bell size={14} />
                      {active.remindersMuted ? "Санамсаргүй болгох" : "Санамсаргүй"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    className={`${primary} w-full`}
                    data-fasting-primary
                    disabled={
                      now === null ||
                      [
                        "boot",
                        "loading",
                        "not-configured",
                        "conflict",
                      ].includes(storage.status) ||
                      !!storage.error?.includes("coordinator") ||
                      (!storage.lastSyncedAt && storage.status !== "synced")
                    }
                    onClick={() => {
                      setEditing(undefined);
                      setModal("plan");
                    }}
                  >
                    Уурхайгаа төлөвлөөрэй
                    <ArrowRight size={17} />
                  </button>
                  <p className="mt-4 text-xs text-[var(--muted-foreground)]">
                    Галзуу байхгүй. Галзуу байхгүй. Та хүссэн үедээ дуусгаж болно.
                  </p>
                </>
              )}
            </Surface>
            <div className="space-y-6">
              <Surface>
                <Guide
                  card={preview}
                  preview={selected !== null && selected !== current.id}
                />
                {selected && (
                  <button
                    className={`${button} mt-5`}
                    onClick={() => setSelected(null)}
                  >
                    Одоогийн удирдамж руу буцах
                  </button>
                )}
              </Surface>
              <div className="flex items-start gap-3 px-2 text-[var(--muted-foreground)]">
                <Info size={18} className="mt-1 shrink-0" />
                <Muted>
                  Мацгийн талаар сэдэв тус бүрээр уншаарай. Хугацааг баримжаагаар өгсөн бөгөөд хүн бүрд өөр байж болно.
                </Muted>
              </div>
            </div>
          </div>
          <Surface>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="mb-1 text-xs uppercase tracking-[.16em] text-[var(--accent-foreground)]">
                  МАЦГИЙН ТУХАЙ
                </p>
                <h2 className="text-xl font-semibold">Замын дагуу</h2>
              </div>
              <Muted>
                Аливаа хяналтын цэгт урьдчилан үзнэ үү. Таны таймер байгаа байрандаа үлдэнэ.
              </Muted>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {timeline.map((c) => {
                const isCurrent = c.id === reading.id,
                  past =
                    (state?.elapsed ?? 0) > c.deliveryCheckpointMinutes * 60;
                return (
                  <button
                    key={c.id}
                    aria-pressed={(selected ?? current.id) === c.id}
                    className={`flex min-h-20 items-center gap-3 rounded-xl border p-4 text-left transition-colors hover:bg-[var(--accent-soft)] ${(selected ?? current.id) === c.id ? "border-border bg-[var(--accent-soft)]" : "border-[var(--border)]"}`}
                    onClick={() => setSelected(c.id)}
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-foreground)]">
                      {past && !isCurrent ? (
                        <Check size={14} />
                      ) : (
                        <span className="text-xs">
                          {c.deliveryCheckpointMinutes / 60}h
                        </span>
                      )}
                    </span>
                    <span>
                      <span className="block text-xs text-[var(--muted-foreground)]">
                        {c.timeRangeLabel} ·{" "}
                        {isCurrent
                          ? "Одоогийн уншлага"
                          : past
                            ? "Өмнөх уншлага"
                            : "Ирэх уншлага"}
                      </span>
                      <span className="text-sm font-medium">{c.title}</span>
                    </span>
                    <ChevronRight className="ml-auto shrink-0" size={15} />
                  </button>
                );
              })}
            </div>
            {active && (
              <p className="mt-5 text-sm text-[var(--accent-foreground)]">
                {plannedDurationLabel(active.plannedDurationSeconds)} · боловсролын хяналтын цэгээс хараат бус.
              </p>
            )}
          </Surface>
          <Surface>
            <Guide card={autophagyGuide} />
          </Surface>
        </>
      )}
      <Dialog
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open) {
            setModal(null);
            setEditing(undefined);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target =
              document.querySelector<HTMLElement>(
                "[data-fasting-primary]:not([disabled])",
              ) ??
              document.querySelector<HTMLElement>(
                'nav[aria-label="Fasting"] a[aria-current="page"]',
              );
            target?.focus({ preventScroll: true });
          }}
          className="fasting-module !border-[var(--border)] !bg-[var(--card)] !text-[var(--foreground)]"
        >
          <DialogTitle className="!text-[var(--foreground)]">
            {modal === "end"
              ? "Төгсгөлөө бичээрэй"
              : modal === "check"
                ? "Та өөрийгөө хэрхэн мэдэрч байна вэ?"
                : modal === "note"
                  ? "Өөртөө зориулсан тэмдэглэл"
                  : modal === "edit"
                    ? "Төлөвлөгөөгөө засварлах"
                    : "Бага зай гаргаарай"}
          </DialogTitle>
          <DialogDescription className="!text-[var(--muted-foreground)]">
            {modal === "end"
              ? "Таны бодит цаг чухал."
              : "Таны амжилтыг өөрчлөх эрх танд байна."}
          </DialogDescription>
          {now !== null && (modal === "plan" || modal === "edit") ? (
            <PlanEditor
              session={modal === "edit" ? session : undefined}
              run={run}
              close={() => setModal(null)}
              now={now}
            />
          ) : now !== null && session && modal === "end" ? (
            <EndForm
              session={session}
              run={run}
              close={() => setModal(null)}
              now={now}
            />
          ) : now !== null && session && modal === "check" ? (
            <CheckInForm
              session={session}
              run={run}
              close={() => setModal(null)}
              now={now}
            />
          ) : session && modal === "note" ? (
            <NoteForm
              session={session}
              run={run}
              close={() => setModal(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
