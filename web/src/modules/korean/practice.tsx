import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Circle, ClipboardPaste, Copy, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { countCompletedSentences, formatAnswers, keepPracticeAnswers, parsePrompts, splitPromptSentences } from "./lib/practice";
import { koreanPracticeStore } from "./lib/practice-store";
import { useSpelling } from "./lib/use-spelling";
import { SpellingTextarea } from "./spelling-textarea";
import "./practice.css";

const inputClass = "w-full rounded-xl border border-[var(--border)] bg-background px-4 py-3 text-xl leading-8 outline-none transition-colors placeholder:text-[var(--muted-foreground)] focus:border-[var(--accent-foreground)] focus:ring-2 focus:ring-[var(--accent-soft)] disabled:opacity-60";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm hover:bg-[var(--card-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export function KoreanPractice() {
  const { sheet, error: storageError, ready } = useSyncExternalStore(koreanPracticeStore.subscribe, koreanPracticeStore.get, koreanPracticeStore.getServer);
  const spelling = useSpelling(ready);
  const [editor, setEditor] = useState<{ draft: string | null; error: string }>({ draft: null, error: "" });
  const [pasting, setPasting] = useState(false);
  const [lines, setLines] = useState(false);
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const editorRevision = useRef(0);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const outputRef = useRef<HTMLTextAreaElement>(null);
  const editorOpen = editor.draft !== null;
  const exercises = sheet.exercises.map(exercise => {
    const sentences = splitPromptSentences(exercise.prompt);
    return { ...exercise, sentences, marked: Math.min(countCompletedSentences(exercise.answer), sentences.length) };
  });
  const completed = exercises.filter(exercise => exercise.answer.trim()).length;
  const totalSentences = exercises.reduce((total, exercise) => total + exercise.sentences.length, 0);
  const markedSentences = exercises.reduce((total, exercise) => total + exercise.marked, 0);
  const output = formatAnswers(exercises, lines ? "\n" : " ");
  const copyFailed = failedCopy === output;

  useEffect(() => {
    if (editorOpen) promptRef.current?.focus();
  }, [editorOpen]);

  useEffect(() => () => { editorRevision.current += 1; }, []);

  function lessonText() {
    return sheet.exercises.map(exercise => `${exercise.number}. ${exercise.prompt}`).join("\n");
  }

  function updateEditor(draft: string | null, error = "") {
    editorRevision.current += 1;
    setEditor({ draft, error });
  }

  async function pasteLesson() {
    const revision = editorRevision.current;
    const fallbackDraft = editor.draft ?? lessonText();
    setPasting(true);
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (revision === editorRevision.current) {
        updateEditor(fallbackDraft, "Түр санах ойд хандаж чадсангүй. Хичээлийн талбарт төхөөрөмжийнхөө буулгах үйлдлийг ашиглана уу.");
      }
      return;
    } finally {
      setPasting(false);
    }

    if (revision !== editorRevision.current) return;
    if (!text.trim()) {
      updateEditor(fallbackDraft, "Түр санах ой хоосон байна. Хичээлийн өгүүлбэрээ хуулж дахин оролдоно уу.");
      return;
    }
    updatePrompts(text);
  }

  function updatePrompts(draft: string | null) {
    if (draft === null) return;
    try {
      const parsed = parsePrompts(draft);
      const current = koreanPracticeStore.get().sheet.exercises;
      const removedAnswers = current.some(old => old.answer.trim() && !parsed.some(exercise => exercise.number === old.number && exercise.prompt === old.prompt));
      if (removedAnswers && !window.confirm("Зарим хариулсан өгүүлбэрийг устгасан эсвэл дахин бичсэн. Хуудсыг шинэчлэх нь эдгээр хариултыг арилгана. үргэлжлүүлнэ үү?")) return;
      koreanPracticeStore.set(previous => ({
        exercises: keepPracticeAnswers(parsed, previous.exercises),
      }));
      updateEditor(null);
    } catch (error) {
      updateEditor(draft, error instanceof Error ? error.message : "Шилтийг үүсгэж чадахгүй байна.");
    }
  }

  async function copyAnswers() {
    setFailedCopy(null);
    try {
      await navigator.clipboard.writeText(output);
      toast.success("Хариулуудыг хавтан дээр хуулбарласан", { id: "copy-korean-answers" });
    } catch {
      outputRef.current?.focus();
      outputRef.current?.select();
      setFailedCopy(output);
    }
  }

  if (!ready) return <p role="status" className="text-sm text-[var(--muted-foreground)]">Сургалтын хуудсыг ачаалах…</p>;

  return <div className="korean-practice space-y-5">
    <header className="life-page-header">
      <div>
        <p className="v2-eyebrow">СОЛОНГОС ХЭЛ</p>
        <h1 className="text-3xl font-semibold tracking-tight">Солонгос хэлний дасгал</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">Өгүүлбэрийг солонгос хэлээр бичээд, дуусмагцаа бүх хариултаа хуулж аваарай.</p>
      </div>
    </header>
    <p role={storageError ? "alert" : "status"} className="text-xs text-[var(--muted-foreground)]">
      {storageError ?? "Зөвхөн энэ хөтөчид автоматаар хадгална."}
    </p>
    <p role="status" className="text-xs text-[var(--muted-foreground)]">
      {spelling.status === "loading" ? "Солонгос бичгийн толь ачаалал…" : spelling.status === "error" ? <>Зохиоллын шалгалт байхгүй. Та үргэлжлүүлэн бичиж болно. <button type="button" className="underline" onClick={spelling.retry}>Зохиоллын шалгалтыг дахин туршаарай</button></> : "Зөв бичих дүрмийг энэ төхөөрөмж дээр шалгана. Танихгүй үг, зарим нэрийг улаанаар тэмдэглэнэ."}
    </p>
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <section aria-labelledby="lesson-heading" className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="lesson-heading" className="text-lg font-semibold">Практик хуудас</h2>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">{completed} нь {exercises.length} хариулав</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} aria-expanded={editorOpen} aria-controls="lesson-editor" onClick={() => updateEditor(editorOpen ? null : lessonText())}><PencilLine size={15} aria-hidden="true" />{editorOpen ? "Эрдэнэтчийг хаах" : "Сургалтыг засварлах"}</button>
            <Button type="button" variant="outline" className="min-h-11 gap-2 px-4" disabled={pasting} onClick={() => void pasteLesson()}>
              <ClipboardPaste aria-hidden="true" />Сургалтыг элсүүлнэ
            </Button>
          </div>
        </div>
        {editorOpen && <form id="lesson-editor" className="life-surface space-y-3 p-5" onSubmit={event => { event.preventDefault(); updatePrompts(editor.draft); }}>
          <label htmlFor="lesson-prompts" className="block text-sm font-medium">Сургалтын өгүүлбэрийг хавсаргана уу</label>
          <p id="lesson-prompts-help" className="text-xs leading-5 text-[var(--muted-foreground)]">Тоолсон жагсаалт эсвэл нэг шугамаар нэг өгүүлбэрийг ашиглана. Нэг өгүүлбэр бүр хариултын оруулга болдог. Хувьсгалгүй өгүүлбэрүүдийн хариулт хэвээр үлддэг.</p>
          <textarea ref={promptRef} id="lesson-prompts" rows={8} className={inputClass} value={editor.draft ?? ""} aria-describedby="lesson-prompts-help" onChange={event => updateEditor(event.target.value)} placeholder={"1. Надад мөнгө хэрэгтэй.\n2. Энэ талх хямд."} />
          {editor.error && <p role="alert" className="text-sm text-red-500">{editor.error}</p>}
          <div className="flex gap-3">
            <button type="submit" className="v2-primary-button">Шинэчлэлийн хуудас</button>
            <button type="button" className={secondaryButton} onClick={() => updateEditor(null)}>Цуцлах</button>
          </div>
        </form>}
        {totalSentences > 0 && <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs leading-5 text-[var(--muted-foreground)]">
          <p>Солонгос хэлний өгүүлбэрийг нэг цэгээр дуусгах нь дараагийн Англи хэлний өгүүлбэрийг ногоон өнгөтэй болгоно.</p>
          <p role="status" className="tabular-nums">{totalSentences} өгүүлбэрээс {markedSentences}-г тэмдэглэсэн</p>
        </div>}
        <div className="space-y-4">
          {exercises.map(exercise => (
            <div key={`${exercise.number}:${exercise.prompt}`} className="life-surface p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] px-1 text-sm font-semibold text-[var(--accent-foreground)]">{exercise.number}.</span>
                <ul aria-label={`Хариулт өгөх англи хэлний өгүүлбэрүүд ${exercise.number}`} className="min-w-0 flex-1 space-y-2 pt-0.5 text-base font-medium leading-7">
                  {exercise.sentences.map((sentence, index) => {
                    const marked = index < exercise.marked;
                    const StatusIcon = marked ? Check : Circle;
                    return <li key={index} className={`flex items-start gap-2 break-words ${marked ? "text-[var(--success)]" : "text-[var(--v2-amber)]"}`}>
                      <StatusIcon className="mt-1.5 size-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="sr-only">{marked ? "тэмдэглэгдсэн. " : "үлдсэн. "}</span>
                        {sentence.trim()}
                      </span>
                    </li>;
                  })}
                </ul>
              </div>
              <label htmlFor={`korean-answer-${exercise.number}`} className="sr-only">{exercise.prompt} — Солонгос хариулт {exercise.number}</label>
              <SpellingTextarea id={`korean-answer-${exercise.number}`} value={exercise.answer} checker={spelling} onChange={answer => {
                koreanPracticeStore.set(previous => ({
                  exercises: previous.exercises.map(item => item.number === exercise.number && item.answer !== answer ? { ...item, answer } : item),
                }));
              }} />
            </div>
          ))}
        </div>
        {!exercises.length && <p className="life-surface p-6 text-sm text-[var(--muted-foreground)]">Сургалт эхлэхийн тулд өгүүлбэрийг Edit хичээл дээр хавсаргана уу.</p>}
      </section>
      <aside aria-labelledby="answers-heading" className="life-surface min-w-0 space-y-5 p-5 sm:p-6 lg:sticky lg:top-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="v2-eyebrow">ХУУЛАХАД БЭЛЭН</p>
            <h2 id="answers-heading" className="text-xl font-semibold">Таны хариулт</h2>
          </div>
          <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-foreground)]">{completed} / {exercises.length}</span>
        </div>
        <p className="text-sm leading-6 text-[var(--muted-foreground)]">Таны бичиж буй бүх зүйл энд анхны дугаараасаа гарч ирнэ. Цэвэр хариултыг орхино.</p>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-[var(--muted-foreground)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-foreground)]" checked={lines} onChange={event => setLines(event.target.checked)} />Нэг шугамд нэг хариулт</label>
        <textarea ref={outputRef} aria-label="Солонгос хэлний хариулт цуглуулсан" lang="ko" readOnly spellCheck={false} className={`${inputClass} min-h-64 resize-y bg-[var(--card-elevated)] lg:h-[min(48vh,32rem)]`} value={output} placeholder="Таны дурдсан хариуд энд гарч ирнэ…" onFocus={event => event.target.select()} />
        <button type="button" className="v2-primary-button w-full disabled:cursor-not-allowed disabled:opacity-50" disabled={!output} onClick={() => void copyAnswers()}>
          <Copy size={16} aria-hidden="true" />Бүх хариултыг хуулбарлуулаарай
        </button>
        <p role={copyFailed ? "alert" : undefined} className="min-h-5 text-xs leading-5 text-[var(--muted-foreground)]">
          {copyFailed ? "Түр санах ойд хандаж чадсангүй. Сонгосон хариултаа цэснээс хуулах эсвэл Ctrl+C, ⌘C дарна уу." : "Бүх хариултыг онцолхын тулд хариултын талбайг сонгоно уу."}
        </p>
      </aside>
    </div>
  </div>;
}
