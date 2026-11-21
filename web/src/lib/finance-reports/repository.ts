import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { APP_AI_SETTINGS } from "@/lib/ai-response";
import { ensureSchema, getSql } from "../db/client";
import { latestCompletedWeek, reportPeriod, shiftDate } from "./periods";
import { claimable, LEASE_MS, terminal } from "./policy";
import type { ReportConfig } from "./config";
import type { ReportRun } from "./types";

export const PROMPT_VERSION = "finance-overview-v2";
export class ReportRateLimit extends Error {}
export type DeliveryEvent = { id: string; emailId: string; type: string; at: string; reportId: string | null };

export function newReport(config: ReportConfig, kind: ReportRun["kind"], now: Date, requestId?: string, weekStart?: string): ReportRun {
  const period = reportPeriod(kind, now, config.timezone, weekStart);
  return {
    id: randomUUID(), kind, recipient: config.recipient, sender: config.sender, revision: 1,
    dedupeKey: kind === "manual" ? `manual/${requestId}` : `scheduled/${period.start}`,
    period, model: APP_AI_SETTINGS.model, language: config.language, promptVersion: PROMPT_VERSION,
    facts: null, factsHash: null, overview: null, usage: null, rendered: null,
    generationStatus: "pending", deliveryStatus: "pending", attempts: 0,
    leaseToken: null, leaseUntil: null, nextAttemptAt: null, providerEmailId: null,
    firstSendAttemptAt: null, acceptedAt: null, deliveredAt: null, lastError: null,
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
}

export class ReportRepository {
  constructor(private sql: ReturnType<typeof postgres>, private ready: () => Promise<void> = async () => {}) {}

  async manual(config: ReportConfig, requestId: string, now: Date): Promise<ReportRun> {
    await this.ready();
    const sql = this.sql;
    const run = newReport(config, "manual", now, requestId);
    const result = await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtext(${config.recipient}), 641)`;
      const [old] = await tx`select payload from finance_report_runs where recipient=${config.recipient} and dedupe_key=${run.dedupeKey} and revision=1`;
      if (old) return old.payload as ReportRun;
      const [count] = await tx`select count(*)::int as n from finance_report_runs where recipient=${config.recipient} and kind='manual' and created_at > ${new Date(now.getTime() - 24 * 3600000)}`;
      if (count!.n >= 3) throw new ReportRateLimit("At most three new overviews per 24 hours.");
      await tx`insert into finance_report_runs (id,recipient,dedupe_key,revision,kind,created_at,payload) values (${run.id},${run.recipient},${run.dedupeKey},1,'manual',${now},${tx.json(run)})`;
      return run;
    });
    return result as ReportRun;
  }

  /** The checkpoint advances only in the same transaction that creates its job. */
  async schedule(config: ReportConfig, now: Date, limit = 2): Promise<void> {
    await this.ready();
    const latest = latestCompletedWeek(now, config.timezone), sql = this.sql;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtext(${config.recipient}), 641)`;
      const [state] = await tx`select week_start from finance_report_dispatch_state where recipient=${config.recipient} for update`;
      let week = state ? shiftDate(state.week_start, 7) : latest;
      for (let i = 0; i < limit && week <= latest; i++, week = shiftDate(week, 7)) {
        const run = newReport(config, "scheduled", now, undefined, week);
        await tx`insert into finance_report_runs (id,recipient,dedupe_key,revision,kind,created_at,payload) values (${run.id},${run.recipient},${run.dedupeKey},1,'scheduled',${now},${tx.json(run)}) on conflict do nothing`;
        await tx`insert into finance_report_dispatch_state (recipient,week_start) values (${config.recipient},${week}) on conflict (recipient) do update set week_start=excluded.week_start`;
      }
    });
  }

  async get(id: string): Promise<ReportRun | null> {
    await this.ready();
    const [row] = await this.sql`select payload from finance_report_runs where id=${id}`;
    return row?.payload as ReportRun ?? null;
  }

  async corrected(config: ReportConfig, id: string, requestId: string, now: Date): Promise<ReportRun | null> {
    await this.ready();
    return await this.sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtext(${config.recipient}), 641)`;
      const [existing] = await tx`select payload from finance_report_runs where recipient=${config.recipient} and payload->>'revisionRequestId'=${requestId}`;
      if (existing) return existing.payload as ReportRun;
      const [row] = await tx`select payload from finance_report_runs where id=${id} and recipient=${config.recipient}`;
      if (!row) return null;
      const original = row.payload as ReportRun;
      const [count] = await tx`select count(*)::int as n from finance_report_runs where recipient=${config.recipient} and payload->>'revisionRequestId' is not null and created_at > ${new Date(now.getTime() - 86400000)}`;
      if (count!.n >= 3) throw new ReportRateLimit("At most three corrected reports per 24 hours.");
      const [latest] = await tx`select max(revision)::int as n from finance_report_runs where recipient=${config.recipient} and dedupe_key=${original.dedupeKey}`;
      const run = { ...newReport(config, original.kind, now), dedupeKey: original.dedupeKey,
        revision: Number(latest!.n) + 1, revisionRequestId: requestId,
        period: { ...original.period, cutoff: original.kind === "scheduled" ? now.toISOString() : original.period.cutoff } };
      await tx`insert into finance_report_runs (id,recipient,dedupe_key,revision,kind,created_at,payload) values (${run.id},${run.recipient},${run.dedupeKey},${run.revision},${run.kind},${now},${tx.json(run)})`;
      return run;
    }) as ReportRun | null;
  }

  async claim(id: string, now: Date, force = false): Promise<ReportRun | null> {
    await this.ready();
    return await this.sql.begin(async tx => {
      const [row] = await tx`select payload from finance_report_runs where id=${id} for update`;
      if (!row) return null;
      const run = row.payload as ReportRun;
      if (!claimable(force ? { ...run, nextAttemptAt: null } : run, now)) return null;
      run.attempts++; run.leaseToken = randomUUID(); run.leaseUntil = new Date(now.getTime() + LEASE_MS).toISOString(); run.updatedAt = now.toISOString();
      await tx`update finance_report_runs set lease_until=${run.leaseUntil}, payload=${tx.json(run)} where id=${id}`;
      return run;
    }) as ReportRun | null;
  }

  /** Lease token fencing prevents a timed-out worker overwriting a new owner. */
  async save(run: ReportRun): Promise<ReportRun> {
    await this.ready();
    return await this.sql.begin(async tx => {
      const [row] = await tx`select payload from finance_report_runs where id=${run.id} for update`;
      const saved = row?.payload as ReportRun | undefined;
      if (!saved || saved.leaseToken !== run.leaseToken) throw new Error("report_lease_lost");
      // A webhook may arrive while a send response is still in flight.
      if (terminal(saved.deliveryStatus)) {
        run = { ...run, deliveryStatus: saved.deliveryStatus, providerEmailId: saved.providerEmailId,
          acceptedAt: saved.acceptedAt ?? run.acceptedAt, deliveredAt: saved.deliveredAt, lastError: saved.lastError };
      }
      if (run.providerEmailId) {
        const events = await tx`select event_type, occurred_at from finance_report_events where email_id=${run.providerEmailId} order by occurred_at`;
        for (const event of events) {
          if (event.event_type === "email.bounced") { run.deliveryStatus = "bounced"; run.lastError = "email_bounced"; }
          else if (event.event_type === "email.failed" && run.deliveryStatus !== "bounced") { run.deliveryStatus = "failed"; run.lastError = "provider_delivery_failed"; }
          else if (event.event_type === "email.delivered" && !["bounced", "failed"].includes(run.deliveryStatus)) {
            run.deliveryStatus = "delivered"; run.deliveredAt = new Date(event.occurred_at).toISOString();
          }
        }
      }
      await tx`update finance_report_runs set delivery_status=${run.deliveryStatus}, lease_until=${run.leaseUntil}, next_attempt_at=${run.nextAttemptAt}, payload=${tx.json(run)} where id=${run.id}`;
      return run;
    }) as ReportRun;
  }

  async recoverable(now: Date, limit = 2): Promise<string[]> {
    await this.ready();
    const rows = await this.sql`select id from finance_report_runs where delivery_status in ('pending','sending','unknown') and (lease_until is null or lease_until <= ${now}) and (next_attempt_at is null or next_attempt_at <= ${now}) and (payload->>'attempts')::int < 8 order by created_at limit ${limit}`;
    return rows.map(r => r.id as string);
  }

  async status(limit = 20): Promise<ReportRun[]> {
    await this.ready();
    const rows = await this.sql`select payload from finance_report_runs order by created_at desc limit ${limit}`;
    return rows.map(row => row.payload as ReportRun);
  }

  async latestManual(recipient: string): Promise<ReportRun | null> {
    await this.ready();
    const [row] = await this.sql`select payload from finance_report_runs where recipient=${recipient}
      and kind='manual' and payload->'rendered' <> 'null'::jsonb order by created_at desc, id desc limit 1`;
    return row?.payload as ReportRun ?? null;
  }

  async event(event: DeliveryEvent): Promise<void> {
    await this.ready();
    await this.sql.begin(async tx => {
      // Lock the report before inserting the event, ordering competing webhook updates.
      const [row] = await tx`select payload from finance_report_runs where payload->>'providerEmailId'=${event.emailId} or (id=${event.reportId} and payload->>'firstSendAttemptAt' is not null) for update`;
      const inserted = await tx`insert into finance_report_events (id,email_id,event_type,occurred_at,report_id) values (${event.id},${event.emailId},${event.type},${event.at},${event.reportId}) on conflict do nothing returning id`;
      if (!inserted.length || !row) return;
      const run = row.payload as ReportRun;
      const status = event.type === "email.delivered" ? "delivered" : event.type === "email.bounced" ? "bounced" : event.type === "email.failed" ? "failed" : event.type === "email.sent" ? "accepted" : null;
      if (!status || run.deliveryStatus === "bounced" || run.deliveryStatus === "failed" || (run.deliveryStatus === "delivered" && status === "accepted")) return;
      run.deliveryStatus = status; run.providerEmailId = event.emailId;
      run.acceptedAt ??= event.at;
      if (status === "delivered") run.deliveredAt = event.at;
      if (status === "bounced" || status === "failed") run.lastError = status === "bounced" ? "email_bounced" : "provider_delivery_failed";
      run.updatedAt = new Date().toISOString();
      await tx`update finance_report_runs set delivery_status=${status}, payload=${tx.json(run)} where id=${run.id}`;
    });
  }

  /** Keep permanent delivery identities; purge private report contents after retention. */
  async purgeContents(before: Date): Promise<void> {
    await this.ready();
    await this.sql`update finance_report_runs set payload = payload || '{"facts":null,"overview":null,"rendered":null,"usage":null}'::jsonb where created_at < ${before} and delivery_status in ('accepted','delivered','bounced','failed') and payload->'facts' <> 'null'::jsonb`;
    await this.sql`delete from finance_report_events where received_at < ${before}`;
    await this.sql`delete from finance_report_ai_usage where created_at < ${before}`;
  }
}

export const reportRepository = () => new ReportRepository(getSql(), ensureSchema);
