import { isAuthEnabled, SESSION_COOKIE, verifySessionToken } from "../auth";
import { cronAuthorized, cronSecret } from "../cron";
import { secretsMatch } from "../secrets";
import { reportConfig, reportSetup } from "./config";
import { calculateReport } from "./calculate";
import { aiBudgetLedger, generateBudgetedOverview } from "./budget";
import { reconcileReport, verifyDeliveryEvent } from "./delivery";
import { saveLatestOverview } from "./latest-overview";
import { reportPeriod } from "./periods";
import { processReport } from "./pipeline";
import { ReportRateLimit, reportRepository } from "./repository";
import { renderReport } from "./render";
import { readReportSources } from "./sources";
import type { ReportRun } from "./types";

export const reportJson = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function authorizeReports(request: Request, mobileAllowed = false): Promise<Response | null> {
  if (request.headers.has("x-mobile-secret")) {
    const expected = process.env.MOBILE_SECRET?.trim();
    return mobileAllowed && expected && secretsMatch(request.headers.get("x-mobile-secret"), expected) ? null : reportJson({ error: "unauthorized" }, 401);
  }
  if (!isAuthEnabled()) return reportJson({ error: "Report access requires APP_PASSWORD" }, 503);
  const token = request.headers.get("cookie")?.split(";").map(c => c.trim()).find(c => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  if (!await verifySessionToken(token)) return reportJson({ error: "unauthorized" }, 401);
  if (request.method !== "GET" && request.headers.get("origin") !== new URL(request.url).origin) return reportJson({ error: "same_origin_required" }, 403);
  return null;
}

const publicRun = (r: ReportRun) => ({ id: r.id, kind: r.kind, period: r.period, revision: r.revision, generationStatus: r.generationStatus,
  deliveryStatus: r.deliveryStatus, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, acceptedAt: r.acceptedAt,
  deliveredAt: r.deliveredAt, providerEmailId: r.providerEmailId, lastError: r.lastError, createdAt: r.createdAt });

async function requestBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Error("invalid_request");
  const text = await request.text();
  if (text.length > 2048) throw new Error("invalid_request");
  const body = JSON.parse(text);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid_request");
  return body;
}
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{16,100}$/.test(id);
function readyForDelivery() {
  const config = reportConfig(), missing = reportSetup(config);
  if (!config.enabled || missing.length) return reportJson({ error: !config.enabled ? "Finance email reports are not enabled yet." : "Finance email setup is incomplete.", missing }, 503);
  return null;
}
function failure(error: unknown): Response {
  if (error instanceof ReportRateLimit) return reportJson({ error: error.message }, 429);
  if (error instanceof Error && (error.message === "invalid_request" || error instanceof SyntaxError)) return reportJson({ error: "Invalid report request" }, 400);
  const code = error instanceof Error && /^(ai|finance|email)_[a-z_0-9]+$/.test(error.message) ? error.message : "report_operation_failed";
  console.error("Finance report operation failed", { code });
  return reportJson({ error: "The report could not be processed. Retry with the same request.", code }, 503);
}

export async function requestOverview(request: Request): Promise<Response> {
  const denied = await authorizeReports(request, true); if (denied) return denied;
  try {
    const notReady = readyForDelivery(); if (notReady) return notReady;
    const body = await requestBody(request);
    if (!validId(body.requestId)) return reportJson({ error: "A stable requestId is required" }, 400);
    const repository = reportRepository();
    const run = await repository.manual(reportConfig(), body.requestId, new Date());
    const result = await processReport(repository, run.id);
    return reportJson({ ok: true, report: result ? publicRun(result) : publicRun(run) });
  } catch (error) { return failure(error); }
}

export async function retryOverview(request: Request): Promise<Response> {
  const denied = await authorizeReports(request, true); if (denied) return denied;
  try {
    const notReady = readyForDelivery(); if (notReady) return notReady;
    const { reportId } = await requestBody(request);
    if (!validId(reportId)) return reportJson({ error: "Invalid reportId" }, 400);
    const repository = reportRepository(), run = await repository.get(reportId);
    if (!run || run.recipient !== reportConfig().recipient) return reportJson({ error: "Report not found" }, 404);
    // Explicit retries remain bounded by attempts, leases and the provider window.
    const result = await processReport(repository, reportId, true);
    return reportJson({ ok: true, report: publicRun(result ?? run) });
  } catch (error) { return failure(error); }
}

export async function reconcileOverview(request: Request): Promise<Response> {
  const denied = await authorizeReports(request); if (denied) return denied;
  try {
    const { reportId, providerEmailId } = await requestBody(request);
    if (!validId(reportId) || providerEmailId !== undefined && !validId(providerEmailId)) return reportJson({ error: "Invalid report identity" }, 400);
    const repository = reportRepository(), run = await repository.get(reportId);
    if (!run || run.recipient !== reportConfig().recipient) return reportJson({ error: "Report not found" }, 404);
    await repository.event(await reconcileReport(run, providerEmailId as string | undefined));
    return reportJson({ ok: true, report: publicRun((await repository.get(reportId))!) });
  } catch (error) { return failure(error); }
}

export async function correctOverview(request: Request): Promise<Response> {
  const denied = await authorizeReports(request); if (denied) return denied;
  try {
    const notReady = readyForDelivery(); if (notReady) return notReady;
    const { reportId, requestId } = await requestBody(request);
    if (!validId(reportId) || !validId(requestId)) return reportJson({ error: "Stable reportId and requestId are required" }, 400);
    const repository = reportRepository(), run = await repository.corrected(reportConfig(), reportId, requestId, new Date());
    if (!run) return reportJson({ error: "Report not found" }, 404);
    return reportJson({ ok: true, report: publicRun((await processReport(repository, run.id)) ?? run) });
  } catch (error) { return failure(error); }
}

export async function dispatchReports(request: Request): Promise<Response> {
  if (!cronSecret() || !cronAuthorized(request)) return reportJson({ error: "unauthorized" }, 401);
  try {
    const config = reportConfig();
    if (!config.enabled) return reportJson({ ok: true, enabled: false });
    const notReady = readyForDelivery(); if (notReady) return notReady;
    const repository = reportRepository(), now = new Date();
    if (config.scheduledEnabled) await repository.schedule(config, now);
    const jobs = await repository.recoverable(now, 2), results = [];
    // Await every stage: interruption leaves a leased, durable job for recovery.
    for (const id of jobs) {
      if (Date.now() - now.getTime() > 150000) break;
      const run = await processReport(repository, id);
      if (run) results.push(publicRun(run));
    }
    const retentionCutoff = new Date(now.getTime() - config.retentionDays * 86400000);
    const latestManual = await repository.latestManual(config.recipient);
    if (latestManual && Date.parse(latestManual.createdAt) < retentionCutoff.getTime()) {
      await saveLatestOverview(latestManual);
    }
    await repository.purgeContents(retentionCutoff);
    return reportJson({ ok: true, reports: results });
  } catch (error) { return failure(error); }
}

export async function reportsStatus(request: Request): Promise<Response> {
  const denied = await authorizeReports(request); if (denied) return denied;
  try {
    const config = reportConfig();
    const reports = process.env.DATABASE_URL ? await reportRepository().status() : [];
    const aiBudget = process.env.DATABASE_URL ? await aiBudgetLedger().summary() : null;
    return reportJson({ enabled: config.enabled, scheduledEnabled: config.scheduledEnabled, missing: reportSetup(config), aiBudget, reports: reports.map(publicRun) });
  } catch (error) { return failure(error); }
}

export async function previewReport(request: Request): Promise<Response> {
  const denied = await authorizeReports(request); if (denied) return denied;
  try {
    const body = await requestBody(request), config = reportConfig(), now = new Date();
    const period = reportPeriod(body.kind === "manual" ? "manual" : "scheduled", now, config.timezone);
    const facts = calculateReport(await readReportSources(), period, now);
    // Deterministic preview costs no API calls and writes no job or finance document.
    const ai = body.withAi === true ? await generateBudgetedOverview(facts, config.language) : null;
    const rendered = renderReport(facts, ai?.overview ?? null);
    return reportJson({ facts, usage: ai?.usage ?? null, ...rendered });
  } catch (error) { return failure(error); }
}

export async function deliveryWebhook(request: Request): Promise<Response> {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) return reportJson({ error: "Webhook not configured" }, 503);
  let event;
  try {
    const body = await request.text();
    if (body.length > 65536) return reportJson({ error: "Payload too large" }, 413);
    event = verifyDeliveryEvent(body, request.headers, secret);
  } catch { return reportJson({ error: "Invalid webhook" }, 400); }
  try {
    await reportRepository().event(event);
    return reportJson({ ok: true });
  } catch { return reportJson({ error: "Event persistence failed" }, 503); }
}
