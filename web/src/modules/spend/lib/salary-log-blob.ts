import { coordinatorEnabled, readCoordinatedHead, RevisionConflict, type SaveContext } from "@/lib/coordinator-client";
import { loadDocumentState, modifyDocument, type StoredDocument } from "@/lib/db/storage";
import { canonical, matches, type Version } from "@/lib/storage-protocol";
import { estimateSalary } from "@/modules/finance/lib/salary";
import {
  emptySalaryLogs,
  SALARY_LOGS_PATH,
  salaryLogTotals,
  validateSalaryLogs,
  validateSalaryTransition,
  type SalaryLogs,
} from "./salary-logs";

type LegacyEnvelope = { updatedAt: string; data: SalaryLogs; revision: number; operationId: string };
const legacyVersion = (envelope: LegacyEnvelope): Version =>
  ({ generation: "salary-logs-legacy", revision: envelope.revision });

function legacySalaryState(row: StoredDocument | null) {
  if (!row) return { envelope: null, version: null };
  const envelope = row.payload as LegacyEnvelope;
  return { envelope: { ...envelope, data: validateSalaryLogs(envelope.data) }, version: legacyVersion(envelope) };
}

export async function loadSalaryLogs() {
  if (!coordinatorEnabled()) {
    const { envelope, version } = legacySalaryState(await loadDocumentState(SALARY_LOGS_PATH));
    return { envelope: envelope && { updatedAt: envelope.updatedAt, data: envelope.data }, version };
  }
  const head = await readCoordinatedHead(SALARY_LOGS_PATH);
  return {
    envelope: head && !head.deleted
      ? { data: validateSalaryLogs((head.payload as { data?: unknown }).data), updatedAt: head.updatedAt }
      : null,
    version: head && { generation: head.generation, revision: head.revision },
  };
}

export async function salaryLogsSnapshot(workspace = false) {
  try {
    const { envelope, version } = await loadSalaryLogs();
    const entries = envelope?.data.entries ?? [];
    return {
      ...(workspace && { version, canEdit: true }),
      entries: entries.map((entry) => {
        const { netUsd, netMnt } = estimateSalary(entry.grossUsd, entry.incomeRate);
        return {
          ...(workspace && { incomeRate: entry.incomeRate }),
          id: entry.id, month: entry.month, grossUsd: entry.grossUsd,
          estimatedUsd: netUsd, estimatedMnt: netMnt, receivedMnt: entry.receipt?.amountMnt ?? null,
        };
      }),
      totals: salaryLogTotals(entries),
    };
  } catch {
    // The finance snapshot is still usable during a salary log read outage.
    return null;
  }
}

export async function saveLegacySalaryLogs(input: unknown, context?: SaveContext) {
  if (!context || !/^[a-zA-Z0-9_-]{16,100}$/.test(context.operationId)) {
    throw new Error("Санахын өмнө энэ үйлчлүүлэгчийг дахин ачаарай.");
  }
  const data = validateSalaryLogs(input);
  return modifyDocument(SALARY_LOGS_PATH, (row) => {
    const { envelope, version } = legacySalaryState(row);
    if (envelope?.operationId === context.operationId) {
      if (canonical(envelope.data) !== canonical(data)) throw new Error("Үйл ажиллагааны ID-г дахин ашигласан.");
      return {
        save: null,
        value: { value: envelope.data, updatedAt: envelope.updatedAt, version: legacyVersion(envelope) },
      };
    }
    if (!matches(version, context.expected)) throw new RevisionConflict();
    validateSalaryTransition(envelope?.data ?? emptySalaryLogs(), data);
    const updatedAt = new Date();
    const payload: LegacyEnvelope = {
      data,
      revision: (version?.revision ?? 0) + 1,
      operationId: context.operationId,
      updatedAt: updatedAt.toISOString(),
    };
    return {
      save: { payload, updatedAt },
      value: { value: data, updatedAt: payload.updatedAt, version: legacyVersion(payload) },
    };
  }, "system", context.operationId);
}
