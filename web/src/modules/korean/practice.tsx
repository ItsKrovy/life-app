import { useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, PencilLine } from "lucide-react";
import { DataBoundary } from "@/components/ui/data-loading";
import { formatAnswers, keepPracticeAnswers, parsePrompts } from "./lib/practice";
import { koreanStore } from "./lib/store";
import "./practice.css";

const inputClass = "w-full rounded-xl border border-[var(--border)] bg-background px-4 py-3 text-base leading-7 outline-none transition-colors placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] disabled:opacity-60";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm hover:bg-[var(--card-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export function KoreanPractice() {
  const data = useSyncExternalStore(koreanStore.subscribe, koreanStore.get, koreanStore.getServer);
  const storage = useSyncExternalStore(koreanStore.subscribeStorage, koreanStore.getStorage, koreanStore.getServerStorage);
  const [promptDraft, setPromptDraft] = useState<string | null>(null);
  const [promptError, setPromptError] = useState("");
  const [lines, setLines] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [copyError, setCopyError] = useState("");
  const outputRef = useRef<HTMLTextAreaElement>(null);
  const exercises = data.practice.exercises;
  const completed = exercises.filter(exercise => exercise.answer.trim()).length;
  const output = formatAnswers(exercises, lines ? "\n" : " ");
  const locked = storage.status === "conflict";
  const copied = !!output && copiedText === output;

  function updatePrompts() {
    if (locked || promptDraft === null) return;
    try {
      const parsed = parsePrompts(promptDraft);
      const current = koreanStore.get().practice.exercises;
      const removedAnswers = current.some(old => old.answer.trim() && !parsed.some(exercise => exercise.number === old.number && exercise.prompt === old.prompt));
      if (removedAnswers && !window.confirm("Some answered sentences were removed or rewritten. Updating the sheet will clear those answers. Continue?")) return;
      koreanStore.set(previous => ({
        ...previous,
        updatedAt: new Date().toISOString(),
        practice: { exercises: keepPracticeAnswers(parsed, previous.practice.exercises) },
      }));
      setPromptDraft(null);
      setPromptError("");
    } catch (error) {
      setPromptError(error instanceof Error ? error.message : "Unable to create the sheet.");
    }
  }

  async function copyAnswers() {
    setCopyError("");
    try {
      await navigator.clipboard.writeText(output);
      setCopiedText(output);
    } catch {
      outputRef.current?.focus();
      outputRef.current?.select();
      setCopyError("Your answers are selected. Press Ctrl+C or ⌘C to copy.");
    }
  }

  return <div className="korean-practice space-y-5">
    <header className="life-page-header">
      <div>
        <p className="v2-eyebrow">KOREAN · SENTENCE PRACTICE</p>
        <h1 className="text-3xl font-semibold tracking-tight">Your lesson, in one place.</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">Read the sentence, write your Korean, and copy all your answers when you’re ready.</p>
      </div>
    </header>
    <DataBoundary source={koreanStore} label="Loading your Korean lesson…">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p role="status" className="text-xs text-[var(--muted)]">
          {storage.status === "synced" ? "Lesson synced" : storage.status === "syncing" ? "Saving lesson…" : locked ? "Choose which copy to keep before editing." : storage.error ? "Saved on this device · sync unavailable." : "Your work saves automatically."}
        </p>
        <button type="button" className="min-h-10 text-xs text-[var(--muted)] underline underline-offset-4" onClick={() => void koreanStore.refresh()}>Retry sync</button>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section aria-labelledby="lesson-heading" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="lesson-heading" className="text-lg font-semibold">Practice sheet</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">{completed} of {exercises.length} answered</p>
            </div>
            <button type="button" className={secondaryButton} disabled={locked} aria-expanded={promptDraft !== null} aria-controls="lesson-editor" onClick={() => {
              setPromptDraft(promptDraft === null ? exercises.map(exercise => `${exercise.number}. ${exercise.prompt}`).join("\n") : null);
              setPromptError("");
            }}><PencilLine size={15} aria-hidden="true" />{promptDraft === null ? "Edit lesson" : "Close editor"}</button>
          </div>
          {promptDraft !== null && <form id="lesson-editor" className="life-surface space-y-3 p-5" onSubmit={event => { event.preventDefault(); updatePrompts(); }}>
            <label htmlFor="lesson-prompts" className="block text-sm font-medium">Paste your lesson sentences</label>
            <p id="lesson-prompts-help" className="text-xs leading-5 text-[var(--muted)]">Use a numbered list or one sentence per line. Each sentence becomes an answer input. Answers for unchanged sentences stay in place.</p>
            <textarea id="lesson-prompts" rows={8} className={inputClass} value={promptDraft} disabled={locked} aria-describedby="lesson-prompts-help" onChange={event => setPromptDraft(event.target.value)} placeholder={"1. I need money.\n2. This bread is cheap."} />
            {promptError && <p role="alert" className="text-sm text-red-500">{promptError}</p>}
            <div className="flex gap-3">
              <button type="submit" className="v2-primary-button" disabled={locked}>Update sheet</button>
              <button type="button" className={secondaryButton} onClick={() => setPromptDraft(null)}>Cancel</button>
            </div>
          </form>}
          <div className="space-y-4">
            {exercises.map(exercise => <div key={`${exercise.number}:${exercise.prompt}`} className="life-surface p-5 sm:p-6">
              <label htmlFor={`korean-answer-${exercise.number}`} className="flex items-start gap-3">
                <span className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] px-1 text-sm font-semibold text-[var(--accent)]">{exercise.number}.</span>
                <span className="pt-0.5 text-base font-medium leading-7">{exercise.prompt}</span>
                <span className="sr-only"> — Korean answer {exercise.number}</span>
              </label>
              <textarea id={`korean-answer-${exercise.number}`} lang="ko" rows={3} spellCheck={false} autoCapitalize="off" className={`${inputClass} mt-4 resize-y`} placeholder="한국어로 써 보세요…" value={exercise.answer} disabled={locked} onChange={event => {
                const answer = event.target.value;
                koreanStore.set(previous => ({
                  ...previous,
                  updatedAt: new Date().toISOString(),
                  practice: { exercises: previous.practice.exercises.map(item => item.number === exercise.number ? { ...item, answer } : item) },
                }));
              }} />
            </div>)}
          </div>
          {!exercises.length && <p className="life-surface p-6 text-sm text-[var(--muted)]">Paste your sentences in Edit lesson to start practicing.</p>}
        </section>
        <aside aria-labelledby="answers-heading" className="life-surface min-w-0 space-y-5 p-5 sm:p-6 lg:sticky lg:top-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="v2-eyebrow">READY TO COPY</p>
              <h2 id="answers-heading" className="text-xl font-semibold">Your answers</h2>
            </div>
            <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent)]">{completed} / {exercises.length}</span>
          </div>
          <p className="text-sm leading-6 text-[var(--muted)]">Everything you type appears here, with its original number. Blank answers are skipped.</p>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-[var(--muted)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={lines} onChange={event => setLines(event.target.checked)} />One answer per line</label>
          <textarea ref={outputRef} aria-label="Collected Korean answers" lang="ko" readOnly spellCheck={false} className={`${inputClass} min-h-64 resize-y bg-[var(--card-elevated)] lg:h-[min(48vh,32rem)]`} value={output} placeholder="Your numbered answers will appear here as you type…" onFocus={event => event.target.select()} />
          <button type="button" className="v2-primary-button w-full disabled:cursor-not-allowed disabled:opacity-50" disabled={!output} onClick={() => void copyAnswers()}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? "Copied!" : "Copy all answers"}
          </button>
          <p role="status" className="min-h-5 text-xs leading-5 text-[var(--muted)]">{copyError || (copied ? "Your answers are on your clipboard." : "Click the answer field to select everything, or use the copy button.")}</p>
        </aside>
      </div>
    </DataBoundary>
  </div>;
}
