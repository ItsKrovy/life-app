import { APP_AI_SETTINGS } from "@/lib/ai-response";
import { calculateReport } from "./calculate";
import { generateOverview } from "./ai";
import { generateBudgetedOverview } from "./budget";
import { DeliveryError, sendReport } from "./delivery";
import { saveLatestOverview } from "./latest-overview";
import { AI_FALLBACK_MS, MAX_ATTEMPTS, retryAt, sendRequiresReconciliation, terminal } from "./policy";
import { renderReport } from "./render";
import { factsHash, readReportSources } from "./sources";
import type { ReportRepository } from "./repository";
import type { ReportRun } from "./types";

export type PipelineDependencies = {
  read: typeof readReportSources;
  generate: typeof generateOverview;
  send: typeof sendReport;
  saveOverview: typeof saveLatestOverview;
  now: () => Date;
};
const defaults: PipelineDependencies = { read: readReportSources, generate: generateBudgetedOverview, send: sendReport, saveOverview: saveLatestOverview, now: () => new Date() };
export async function processReport(repository: Pick<ReportRepository, "claim" | "save" | "get">, id: string, force = false, deps: PipelineDependencies = defaults): Promise<ReportRun | null> {
  let run = await repository.claim(id, deps.now(), force);
  if (!run) return repository.get(id);
  const resumedUncertainSend = Boolean(run.firstSendAttemptAt);
  try {
    if (sendRequiresReconciliation(run, deps.now())) {
      run.deliveryStatus = "unknown"; run.lastError = "provider_reconciliation_required";
      run.nextAttemptAt = null; run.attempts = MAX_ATTEMPTS;
      return await release(repository, run, deps.now());
    }
    if (!run.facts) {
      const sources = await deps.read();
      run.facts = calculateReport(sources, run.period, deps.now());
      run.factsHash = factsHash(run.facts); run.generationStatus = "facts";
      run = await repository.save(run);
    }
    if (!run.rendered) {
      if (!run.overview) {
        try {
          run.model = APP_AI_SETTINGS.model;
          const result = await deps.generate(run.facts!, run.language);
          run.overview = result.overview; run.usage = result.usage;
        } catch (error) {
          if (deps.now().getTime() - Date.parse(run.createdAt) < AI_FALLBACK_MS) throw error instanceof Error && /^ai_[a-z_0-9]+$/.test(error.message) ? error : new Error("ai_generation_failed");
          run.generationStatus = "factual_only";
        }
      }
      run.rendered = renderReport(run.facts!, run.overview, { revision: run.revision,
        delayed: run.kind === "scheduled" && deps.now().getTime() - Date.parse(run.createdAt) > 24 * 3600000 || run.kind === "scheduled" && run.period.completed.endExclusive < run.createdAt.slice(0, 10) });
      if (run.overview) run.generationStatus = "ready";
      run = await repository.save(run);
    }
    if (run.kind === "manual") await deps.saveOverview(run);
    // Persist exact payload and possible-send checkpoint before touching the provider.
    if (terminal(run.deliveryStatus)) return await release(repository, run, deps.now());
    run.firstSendAttemptAt ??= deps.now().toISOString(); run.deliveryStatus = "sending"; run.lastError = null;
    run = await repository.save(run);
    if (terminal(run.deliveryStatus)) return await release(repository, run, deps.now());
    run.providerEmailId = await deps.send(run);
    run.deliveryStatus = "accepted"; run.acceptedAt = deps.now().toISOString(); run.nextAttemptAt = null;
    return await release(repository, run, deps.now());
  } catch (error) {
    if (error instanceof DeliveryError) {
      run.deliveryStatus = error.uncertain || resumedUncertainSend ? "unknown" : error.transient ? "pending" : "failed";
      // A later rejection cannot erase a previous attempt's possible acceptance.
      if (!error.uncertain && !resumedUncertainSend) run.firstSendAttemptAt = null;
      run.lastError = error.message;
    } else {
      // A failed database commit after sending must retain the persisted sending checkpoint.
      if (run.deliveryStatus === "accepted" || run.deliveryStatus === "sending") run.deliveryStatus = "unknown";
      run.lastError = error instanceof Error && /^(ai_|finance_|invalid_financial|financial_total|report_lease)/.test(error.message) ? error.message.split(":")[0]! : "report_processing_failed";
    }
    run.nextAttemptAt = terminal(run.deliveryStatus) ? null : retryAt(run, deps.now());
    if (run.attempts >= MAX_ATTEMPTS && run.deliveryStatus === "pending") run.deliveryStatus = "failed";
    return await release(repository, run, deps.now());
  }
}

async function release(repository: Pick<ReportRepository, "save">, run: ReportRun, now: Date) {
  const token = run.leaseToken;
  run.leaseUntil = null; run.updatedAt = now.toISOString();
  const saved = await repository.save(run);
  // Keep the last token for fencing; claim installs a new token atomically.
  return { ...saved, leaseToken: token };
}
