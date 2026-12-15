import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { APP_AI_SETTINGS } from "@/lib/ai-response";
import { ensureSchema, getSql } from "../db/client";
import { generateOverview, overviewRequest } from "./ai";
import type { ReportFacts } from "./types";

export const aiBudgetLimit = () => {
  const dollars = Number(process.env.FINANCE_REPORT_MONTHLY_BUDGET_USD ?? 5);
  if (!Number.isFinite(dollars) || dollars < 0 || dollars > 1000) throw new Error("ai_invalid_budget");
  return Math.floor(dollars * 1_000_000);
};
export const usageEstimate = (usage: Record<string, number>) => {
  if (!Number.isSafeInteger(usage.input_tokens) || !Number.isSafeInteger(usage.output_tokens) || usage.input_tokens < 0 || usage.output_tokens < 0) throw new Error("ai_invalid_usage");
  // GPT-6.3 Astra Standard, conservatively pricing all input as 12-hour cache
  // writes. Above 272k input tokens the whole request uses long-context rates.
  const longContext = usage.input_tokens > 272_000;
  return usage.input_tokens * (longContext ? 40 : 20) + usage.output_tokens * (longContext ? 60 : 40);
};

export class AiBudgetLedger {
  constructor(private sql: ReturnType<typeof postgres>, private ready: () => Promise<void> = async () => {}) {}
  async reserve(model: string, amount: number, limit = aiBudgetLimit(), now = new Date()): Promise<string> {
    if (model !== APP_AI_SETTINGS.model) throw new Error("ai_budget_model_unpriced");
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("ai_invalid_budget_reservation");
    await this.ready();
    const month = now.toISOString().slice(0, 7), id = randomUUID();
    await this.sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtext(${month}), 642)`;
      const [row] = await tx`select coalesce(sum(coalesce(charged_micros,reserved_micros)),0)::bigint as spent from finance_report_ai_usage where month=${month}`;
      if (Number(row!.spent) + amount > limit) throw new Error("ai_monthly_budget_exhausted");
      await tx`insert into finance_report_ai_usage (id,month,model,reserved_micros,status,created_at) values (${id},${month},${model},${amount},'reserved',${now})`;
    });
    return id;
  }
  async settle(id: string, charge: number | null, usage: Record<string, number> | null): Promise<void> {
    await this.ready();
    await this.sql`update finance_report_ai_usage set charged_micros=${charge},status=${charge === null ? "unknown" : "settled"},usage=${usage ? this.sql.json(usage) : null} where id=${id}`;
  }
  async summary(now = new Date()) {
    await this.ready();
    const month = now.toISOString().slice(0, 7);
    const [row] = await this.sql`select coalesce(sum(coalesce(charged_micros,reserved_micros)),0)::bigint as spent,count(*)::int as calls from finance_report_ai_usage where month=${month}`;
    return { month, limitUsd: aiBudgetLimit() / 1e6, conservativeSpentAndReservedUsd: Number(row!.spent) / 1e6, calls: Number(row!.calls) };
  }
}

export const aiBudgetLedger = () => new AiBudgetLedger(getSql(), ensureSchema);

export async function generateBudgetedOverview(facts: ReportFacts, language: string) {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("ai_not_configured");
  const request = overviewRequest(facts, language);
  // UTF-8 bytes bound possible input tokens conservatively. Additional fixed
  // overhead covers message framing. The output limit includes reasoning tokens.
  const reserve = usageEstimate({
    input_tokens: Buffer.byteLength(JSON.stringify(request), "utf8") + 2048,
    output_tokens: request.max_output_tokens,
  });
  const ledger = aiBudgetLedger(), id = await ledger.reserve(request.model, reserve);
  let usage: Record<string, number> | null = null;
  try {
    const result = await generateOverview(facts, language, fetch, value => { usage = value; });
    const estimate = usageEstimate(result.usage);
    await ledger.settle(id, estimate, result.usage);
    return { ...result, usage: { ...result.usage, conservative_cost_micros: estimate } };
  } catch (error) {
    const rejected = error instanceof Error && /^ai_http_(400|401|403|404|409|422|429)(_|$)/.test(error.message);
    await ledger.settle(id, usage ? usageEstimate(usage) : rejected ? 0 : null, usage);
    throw error;
  }
}
