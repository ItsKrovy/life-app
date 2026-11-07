import { useState } from "react";
import {
  activeSession,
  applyFastingAction,
  durationLabel,
  plannedDurationLabel,
  normalizeFasting,
} from "./lib/types";
import { anchoredNow, fastingStore } from "./lib/store";

export function FastingConflictDetails({
  local,
  remote,
}: {
  local: unknown;
  remote: unknown;
}) {
  const [recorded, setRecorded] = useState("");
  const now = anchoredNow();
  const [ending, setEnding] = useState(() => {
    const d = new Date(now);
    return new Date(now - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 19);
  });
  const [error, setError] = useState("");
  const left = normalizeFasting(local),
    right = normalizeFasting(remote);
  const session = activeSession(left) ?? activeSession(right);
  const changed = new Set(
    [...left.sessions, ...right.sessions]
      .filter(
        (s) =>
          JSON.stringify(left.sessions.find((x) => x.id === s.id)) !==
          JSON.stringify(right.sessions.find((x) => x.id === s.id)),
      )
      .map((s) => s.id),
  );
  return (
    <div className="space-y-4 rounded-xl border border-border p-4 text-sm text-foreground">
      <p className="font-medium">Compare the affected values</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          ["This device", left],
          ["Cloud", right],
        ].map(([label, value]) => {
          const d = value as typeof left;
          return (
            <div key={String(label)} className="space-y-2">
              <p className="font-medium text-accent-foreground">{String(label)}</p>
              {d.sessions
                .filter((s) => changed.has(s.id))
                .slice(-5)
                .map((s) => (
                  <div key={s.id} className="space-y-1 break-words">
                    <p>Start: {s.startedAt}</p>
                    <p>Goal: {plannedDurationLabel(s.plannedDurationSeconds)}</p>
                    <p>
                      End: {s.endedAt ?? "Not recorded"}
                      {s.deletedAt ? " · deleted" : ""}
                    </p>
                    {s.note && (
                      <p className="whitespace-pre-wrap">Note: {s.note}</p>
                    )}
                    <p>{s.checkIns.length} check-ins</p>
                  </div>
                ))}
              {JSON.stringify(left.settings) !==
                JSON.stringify(right.settings) && (
                <p>
                  Reminders: goal {d.settings.goalReminder ? "on" : "off"},
                  checkpoints {d.settings.milestoneReminders ? "on" : "off"},
                  check-ins {d.settings.checkInReminders ? "on" : "off"}. Quiet:{" "}
                  {d.settings.quietStart}–{d.settings.quietEnd}. Default:{" "}
                  {d.settings.defaultDurationSeconds
                    ? durationLabel(d.settings.defaultDurationSeconds)
                    : "not selected"}
                  .
                </p>
              )}
            </div>
          );
        })}
      </div>
      {session && (
        <div className="space-y-2 border-t border-border pt-4">
          <p>You can record an ending while resolving synchronization.</p>
          <label className="block">
            Actual ending
            <input
              className="mt-2 w-full rounded-lg bg-card p-3"
              type="datetime-local"
              step="1"
              value={ending}
              onChange={(e) => setEnding(e.target.value)}
            />
          </label>
          <button
            className="min-h-11 rounded-lg bg-primary px-4 text-primary-foreground"
            onClick={() => {
              try {
                const endedAt = new Date(ending).toISOString();
                if (
                  Date.parse(endedAt) <= Date.parse(session.startedAt) ||
                  Date.parse(endedAt) > now
                )
                  throw new Error(
                    "End must be after start and cannot be in the future.",
                  );
                const current = fastingStore.get();
                const change = {
                  action: "end" as const,
                  id: session.id,
                  endedAt,
                };
                if (activeSession(current)?.id === session.id)
                  fastingStore.set(
                    applyFastingAction(
                      current,
                      change,
                      new Date(now).toISOString(),
                      Math.max(Date.now(), now),
                    ),
                  );
                localStorage.setItem(
                  "life:fasting-recorded-end",
                  JSON.stringify(change),
                );
                setRecorded(endedAt);
                setError("");
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "Check the ending time.",
                );
              }
            }}
          >
            Record ending on this device
          </button>
          {recorded && (
            <p role="status">
              Ending recorded at {recorded}. After choosing a copy, apply this
              ending to the same session if needed.
            </p>
          )}
          {error && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
