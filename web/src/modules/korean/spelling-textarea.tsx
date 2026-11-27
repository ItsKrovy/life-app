import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SpellingRange } from "./lib/spelling";
import type { SpellingChecker } from "./lib/use-spelling";

export function SpellingTextarea({ id, value, onChange, checker }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  checker: SpellingChecker;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const [result, setResult] = useState<{ text: string; ranges: SpellingRange[] } | null>(null);
  const { check, status } = checker;

  useEffect(() => {
    if (composing || status !== "ready" || !value) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void check(value).then(ranges => {
        if (!cancelled) setResult({ text: value, ranges });
      });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [value, composing, status, check]);

  function alignMirror() {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    // clientWidth excludes the native scrollbar so both layers wrap identically.
    mirror.style.width = `${input.clientWidth}px`;
    mirror.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
  }

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const observer = new ResizeObserver(alignMirror);
    observer.observe(input);
    alignMirror();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(alignMirror, [value, result]);

  const ranges = !composing && status === "ready" && result?.text === value ? result.ranges : [];
  const content = [];
  let offset = 0;
  for (const range of ranges) {
    content.push(value.slice(offset, range.start));
    content.push(<span key={range.start} className="korean-misspelling">{value.slice(range.start, range.end)}</span>);
    offset = range.end;
  }
  content.push(value.slice(offset), "\n");

  return <div className="korean-spelling-input mt-4">
    <textarea ref={inputRef} id={id} lang="ko" rows={3} spellCheck={false} autoCorrect="off" autoCapitalize="off"
      aria-describedby={`${id}-spelling`} placeholder="한국어로 써 보세요…" value={value}
      onChange={event => onChange(event.target.value)} onScroll={alignMirror}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    <div className="korean-spelling-overlay" aria-hidden="true"><div ref={mirrorRef} className="korean-spelling-mirror" lang="ko">{content}</div></div>
    <span id={`${id}-spelling`} className="sr-only">{ranges.length ? `${ranges.length} боломжтой бичлэг ${ranges.length === 1 ? "алдаа" : "алдаа"}: ${ranges.map(range => value.slice(range.start, range.end)).join(", ")}.` : "Үгийн зөв бичлэгийг шалгана. Өгүүлбэрийн дүрмийг шалгахгүй."}</span>
  </div>;
}
