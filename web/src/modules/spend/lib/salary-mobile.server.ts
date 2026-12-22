import { commitCoordinated, coordinatorEnabled, RevisionConflict } from "@/lib/coordinator-client";
import { canonical, matches, type Version } from "@/lib/storage-protocol";
import { estimateSalary } from "@/modules/finance/lib/salary";
import { loadSalaryLogs, saveLegacySalaryLogs } from "./salary-log-blob";
import { emptySalaryLogs, SALARY_LOGS_PATH, validateSalaryLogs, validateSalaryTransition, type SalaryLog } from "./salary-logs";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handleSalaryMobile(request: Request) {
  if (request.headers.has("origin")) return reply({ ok: false }, 401);
  const invalid = () => reply({ error: "Цалингийн сар, дүн, ханшаа шалгана уу." }, 400);
  const raw = await request.text();
  if (raw.length > 4096) return invalid();
  let entry: SalaryLog;
  let command: { action: string; operationId: string; expected: Version | null; entry: unknown };
  try {
    command = JSON.parse(raw);
    [entry] = validateSalaryLogs({ entries: [command.entry] }).entries;
  } catch {
    return invalid();
  }

  const { action, operationId, expected } = command;
  if (action === "preview") {
    return reply({ ok: true, estimate: estimateSalary(entry.grossUsd, entry.incomeRate) });
  }
  if (!["add", "edit", "receive"].includes(action) || (action === "receive") !== !!entry.receipt ||
      typeof operationId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(operationId) ||
      (expected !== null && (!expected || typeof expected.generation !== "string" || !Number.isSafeInteger(expected.revision)))) {
    return invalid();
  }

  try {
    const { envelope, version } = await loadSalaryLogs();
    const previous = envelope?.data ?? emptySalaryLogs();
    const current = previous.entries.find(row => row.id === entry.id);
    const success = () => reply({ ok: true, operationId, id: entry.id });
    // A lost acknowledgement can be retried even after another row changed.
    if (current && canonical(current) === canonical(entry)) return success();
    if (!matches(version, expected) || current?.receipt || (action === "add") !== !current ||
        (entry.receipt && canonical({ ...entry, receipt: null }) !== canonical(current))) {
      throw new RevisionConflict();
    }
    const data = { entries: current
      ? previous.entries.map(row => row.id === entry.id ? entry : row)
      : [...previous.entries, entry] };
    validateSalaryTransition(previous, data);
    const context = { operationId, expected: version, updatedAt: new Date().toISOString() };
    if (coordinatorEnabled()) {
      await commitCoordinated({ ...context, pathname: SALARY_LOGS_PATH, source: "ui", deleted: false,
        payload: { updatedAt: context.updatedAt, data } });
    } else {
      await saveLegacySalaryLogs(data, context);
    }
    return success();
  } catch (error) {
    if (error instanceof RevisionConflict) {
      return reply({ error: "Цалингийн бүртгэл өөрчлөгдсөн байна. Цонхыг хаагаад шинэчилсэн бүртгэлийг шалгана уу." }, 409);
    }
    return reply({ error: "Цалин хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин оролдоно уу." }, 503);
  }
}
