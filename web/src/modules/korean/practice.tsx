import { useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, PencilLine } from "lucide-react";
import { formatAnswers, keepPracticeAnswers, parsePrompts, splitPromptParts } from "./lib/practice";
import { koreanPracticeStore } from "./lib/practice-store";
import { useSpelling } from "./lib/use-spelling";
import { SpellingTextarea } from "./spelling-textarea";
import "./practice.css";

const inputClass = "w-full rounded-xl border border-[var(--border)] bg-background px-4 py-3 text-xl leading-8 outline-none transition-colors placeholder:text-[var(--muted-foreground)] focus:border-[var(--accent-foreground)] focus:ring-2 focus:ring-[var(--accent-soft)] disabled:opacity-60";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm hover:bg-[var(--card-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export function KoreanPractice() {
  const { sheet, error: storageError, ready } = useSyncExternalStore(koreanPracticeStore.subscribe, koreanPracticeStore.get, koreanPracticeStore.getServer);
  const spelling = useSpelling(ready);
  const [promptDraft, setPromptDraft] = useState<string | null>(null);
  const [promptError, setPromptError] = useState("");
  const [lines, setLines] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [copyError, setCopyError] = useState("");
  const outputRef = useRef<HTMLTextAreaElement>(null);
  const exercises = sheet.exercises;
  const completed = exercises.filter(exercise => exercise.answer.trim()).length;
  const totalParts = exercises.reduce((total, exercise) => total + splitPromptParts(exercise.prompt).length, 0);
  const checkedParts = exercises.reduce((total, exercise) => total + (exercise.checkedParts?.length ?? 0), 0);
  const output = formatAnswers(exercises, lines ? "\n" : " ");
  const copied = !!output && copiedText === output;

  function updatePrompts() {
    if (promptDraft === null) return;
    try {
      const parsed = parsePrompts(promptDraft);
      const current = koreanPracticeStore.get().sheet.exercises;
      const removedAnswers = current.some(old => old.answer.trim() && !parsed.some(exercise => exercise.number === old.number && exercise.prompt === old.prompt));
      if (removedAnswers && !window.confirm("Some answered sentences were removed or rewritten. Updating the sheet will clear those answers. Continue?")) return;
      koreanPracticeStore.set(previous => ({
        exercises: keepPracticeAnswers(parsed, previous.exercises),
      }));
      setPromptDraft(null);
      setPromptError("");
    } catch (error) {
      setPromptError(error instanceof Error ? error.message : "Unable to create the sheet.");
    }
  }

  function togglePart(number: number, index: number) {
    koreanPracticeStore.set(previous => ({
      exercises: previous.exercises.map(item => item.number === number && item.answer.trim() ? {
        ...item,
        checkedParts: item.checkedParts?.includes(index)
          ? item.checkedParts.filter(part => part !== index)
          : [...(item.checkedParts ?? []), index],
      } : item),
    }));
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

  if (!ready) return <p role="status" className="text-sm text-[var(--muted-foreground)]">Loading your practice sheet…</p>;

  return <div className="korean-practice space-y-5">
    <header className="life-page-header">
      <div>
        <p className="v2-eyebrow">KOREAN · SENTENCE PRACTICE</p>
        <h1 className="text-3xl font-semibold tracking-tight">Your lesson, in one place.</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">Read the sentence, write your Korean, and copy all your answers when you’re ready.</p>
      </div>
    </header>
    <p role={storageError ? "alert" : "status"} className="text-xs text-[var(--muted-foreground)]">
      {storageError ?? "Saves automatically in this browser only."}
    </p>
    <p role="status" className="text-xs text-[var(--muted-foreground)]">
      {spelling.status === "loading" ? "Loading Korean spelling dictionary…" : spelling.status === "error" ? <>Spelling check unavailable. You can keep writing. <button type="button" className="underline" onClick={spelling.retry}>Retry spelling check</button></> : "Spelling only · checked on this device. Red underlines mark unrecognized words; names may be flagged. No grammar checking or autocorrect."}
    </p>
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <section aria-labelledby="lesson-heading" className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="lesson-heading" className="text-lg font-semibold">Practice sheet</h2>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">{completed} of {exercises.length} answered</p>
          </div>
          <button type="button" className={secondaryButton} aria-expanded={promptDraft !== null} aria-controls="lesson-editor" onClick={() => {
            setPromptDraft(promptDraft === null ? exercises.map(exercise => `${exercise.number}. ${exercise.prompt}`).join("\n") : null);
            setPromptError("");
          }}><PencilLine size={15} aria-hidden="true" />{promptDraft === null ? "Edit lesson" : "Close editor"}</button>
        </div>
        {promptDraft !== null && <form id="lesson-editor" className="life-surface space-y-3 p-5" onSubmit={event => { event.preventDefault(); updatePrompts(); }}>
          <label htmlFor="lesson-prompts" className="block text-sm font-medium">Paste your lesson sentences</label>
          <p id="lesson-prompts-help" className="text-xs leading-5 text-[var(--muted-foreground)]">Use a numbered list or one sentence per line. Each sentence becomes an answer input. Answers for unchanged sentences stay in place.</p>
          <textarea id="lesson-prompts" rows={8} className={inputClass} value={promptDraft} aria-describedby="lesson-prompts-help" onChange={event => setPromptDraft(event.target.value)} placeholder={"1. I need money.\n2. This bread is cheap."} />
          {promptError && <p role="alert" className="text-sm text-red-500">{promptError}</p>}
          <div className="flex gap-3">
            <button type="submit" className="v2-primary-button">Update sheet</button>
            <button type="button" className={secondaryButton} onClick={() => setPromptDraft(null)}>Cancel</button>
          </div>
        </form>}
        <p className="text-xs leading-5 text-[var(--muted-foreground)]">Click a clause to mark it green when translated; orange means remaining. Editing your answer resets its marks.</p>
        <div className="space-y-4">
          {exercises.map(exercise => {
            const parts = splitPromptParts(exercise.prompt);
            const checked = exercise.checkedParts ?? [];
            return <div key={`${exercise.number}:${exercise.prompt}`} className="life-surface p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] px-1 text-sm font-semibold text-[var(--accent-foreground)]">{exercise.number}.</span>
                <p role="group" aria-label={`English clauses for answer ${exercise.number}`} className="min-w-0 flex-1 pt-0.5 text-base font-medium leading-7">
                  {parts.map((part, index) => <span key={index} role="button" tabIndex={exercise.answer.trim() ? 0 : -1}
                    aria-pressed={checked.includes(index)} aria-disabled={!exercise.answer.trim()}
                    className={`korean-prompt-part${checked.includes(index) ? " korean-prompt-completed" : ""}`}
                    onClick={() => togglePart(exercise.number, index)}
                    onKeyDown={event => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        togglePart(exercise.number, index);
                      }
                    }}>{part}</span>)}
                </p>
              </div>
              <label htmlFor={`korean-answer-${exercise.number}`} className="sr-only">{exercise.prompt} — Korean answer {exercise.number}</label>
              <p role="status" className="sr-only">{checked.length} of {parts.length} clauses marked</p>
              <SpellingTextarea id={`korean-answer-${exercise.number}`} value={exercise.answer} checker={spelling} onChange={answer => {
                koreanPracticeStore.set(previous => ({
                  exercises: previous.exercises.map(item => item.number === exercise.number && item.answer !== answer ? { ...item, answer, checkedParts: [] } : item),
                }));
              }} />
            </div>;
          })}
        </div>
        {!exercises.length && <p className="life-surface p-6 text-sm text-[var(--muted-foreground)]">Paste your sentences in Edit lesson to start practicing.</p>}
      </section>
      <aside aria-labelledby="answers-heading" className="life-surface min-w-0 space-y-5 p-5 sm:p-6 lg:sticky lg:top-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="v2-eyebrow">READY TO COPY</p>
            <h2 id="answers-heading" className="text-xl font-semibold">Your answers</h2>
          </div>
          <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-foreground)]">{completed} / {exercises.length}</span>
        </div>
        <p className="text-sm leading-6 text-[var(--muted-foreground)]">Everything you type appears here, with its original number. Blank answers are skipped.</p>
        <p role="status" className="text-xs text-[var(--muted-foreground)]">{checkedParts} of {totalParts} clauses marked.{checkedParts < totalParts ? " Review orange clauses before copying." : " All clauses marked."}</p>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-[var(--muted-foreground)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-foreground)]" checked={lines} onChange={event => setLines(event.target.checked)} />One answer per line</label>
        <textarea ref={outputRef} aria-label="Collected Korean answers" lang="ko" readOnly spellCheck={false} className={`${inputClass} min-h-64 resize-y bg-[var(--card-elevated)] lg:h-[min(48vh,32rem)]`} value={output} placeholder="Your numbered answers will appear here as you type…" onFocus={event => event.target.select()} />
        <button type="button" className="v2-primary-button w-full disabled:cursor-not-allowed disabled:opacity-50" disabled={!output} onClick={() => void copyAnswers()}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? "Copied!" : "Copy all answers"}
        </button>
        <p role="status" className="min-h-5 text-xs leading-5 text-[var(--muted-foreground)]">{copyError || (copied ? "Your answers are on your clipboard." : "Click the answer field to select everything, or use the copy button.")}</p>
      </aside>
    </div>
  </div>;
}
