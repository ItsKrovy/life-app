import { useCallback, useEffect, useRef, useState } from "react";
import type { SpellingRange, SpellingRequest, SpellingResponse } from "./spelling";

export type SpellingChecker = {
  status: "loading" | "ready" | "error";
  check: (text: string) => Promise<SpellingRange[]>;
  retry: () => void;
};

export function useSpelling(enabled: boolean): SpellingChecker {
  const [status, setStatus] = useState<SpellingChecker["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const workerRef = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const pending = useRef(new Map<number, (ranges: SpellingRange[]) => void>());

  useEffect(() => {
    if (!enabled) return;
    const requests = pending.current;
    let worker: Worker | null = null;
    const clear = () => {
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      }
      workerRef.current = null;
      for (const resolve of requests.values()) resolve([]);
      requests.clear();
    };
    const fail = () => {
      clearTimeout(timeout);
      clear();
      setStatus("error");
    };
    const timeout = setTimeout(fail, 30_000);
    try {
      worker = new Worker(new URL("./spelling.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<SpellingResponse>) => {
        const message = event.data;
        if (message.type === "ready") {
          clearTimeout(timeout);
          workerRef.current = worker;
          setStatus("ready");
        } else if (message.type === "error") {
          fail();
        } else {
          requests.get(message.id)?.(message.ranges);
          requests.delete(message.id);
        }
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
    } catch {
      fail();
    }
    return () => { clearTimeout(timeout); clear(); };
  }, [enabled, attempt]);

  const check = useCallback((text: string) => {
    const worker = workerRef.current;
    if (!worker) return Promise.resolve([]);
    return new Promise<SpellingRange[]>(resolve => {
      const id = ++sequence.current;
      pending.current.set(id, resolve);
      worker.postMessage({ id, text } satisfies SpellingRequest);
    });
  }, []);

  const retry = useCallback(() => {
    setStatus("loading");
    setAttempt(value => value + 1);
  }, []);
  return { status, check, retry };
}
