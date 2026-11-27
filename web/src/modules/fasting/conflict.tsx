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
      <p className="font-medium">нөлөөлсөн үнэ цэнийг харьцуулах</p>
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
                    <p>Эхлэл: {s.startedAt}</p>
                    <p>Зорилго: {plannedDurationLabel(s.plannedDurationSeconds)}</p>
                    <p>
                      Эцэст: {s.endedAt ?? "Бичлэгдээгүй"}
                      {s.deletedAt ? " · устгагдсан" : ""}
                    </p>
                    {s.note && (
                      <p className="whitespace-pre-wrap">Анхааруулга: {s.note}</p>
                    )}
                    <p>{s.checkIns.length} явцын тэмдэглэл</p>
                  </div>
                ))}
              {JSON.stringify(left.settings) !==
                JSON.stringify(right.settings) && (
                <p>
                  Санамжуулалт: гол {d.settings.goalReminder ? "дээр" : "унтраах"}, хяналтын цэгүүд {d.settings.milestoneReminders ? "дээр" : "унтраах"}, бүртгэл {d.settings.checkInReminders ? "дээр" : "унтраах"}. Энх тайван:{" "}
                  {d.settings.quietStart}–{d.settings.quietEnd}. Тодорхойлолт:{" "}
                  {d.settings.defaultDurationSeconds
                    ? durationLabel(d.settings.defaultDurationSeconds)
                    : "сонгосонгүй"}
                  .
                </p>
              )}
            </div>
          );
        })}
      </div>
      {session && (
        <div className="space-y-2 border-t border-border pt-4">
          <p>Синхронизацыг шийдэх үед та төгсгөлөө бичдэг болно.</p>
          <label className="block">
            Бодит төгсгөл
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
                    "Эцэст нь эхлэхээс хойш байх ёстой бөгөөд ирээдүйд байж болохгүй.",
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
                  e instanceof Error ? e.message : "Эцсийн цагийг шалгана уу.",
                );
              }
            }}
          >
            Энэ төхөөрөмж дээр бичлэг дуусах
          </button>
          {recorded && (
            <p role="status">
              Төгсгөл нь: {recorded}. Хуулбар сонгосны дараа шаардлагатай бол энэ төгсгөлөө ижил сеанст хэрэглэнэ.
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
