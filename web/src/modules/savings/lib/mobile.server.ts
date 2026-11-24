import { createHmac } from "node:crypto";
import { documentsConfigured, RevisionConflict } from "@/lib/coordinator-client";
import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { secretsMatch } from "@/lib/secrets";
import { canonical, hash, ProtocolError } from "@/lib/storage-protocol";
import { nowInTimeZone } from "@/lib/timezone";
import { loadSpendData } from "@/modules/spend/lib/spend-blob";
import { readSubscriptionsData } from "@/modules/subscriptions/lib/blob";
import { projectSubscriptions } from "@/modules/subscriptions/lib/projection";
import { reportConfig } from "@/lib/finance-reports/config";
import { savingsRecommendationBasis, withRetirementImpact } from "./cycle-plan";
import type { PlannerSettings } from "./defaults";
import {
  isSavingsAmount, isSavingsDate, latestSavingsPlan, recordSavingsTransaction,
  RETIREMENT_ACCOUNT_ID, savingsMoney, setCurrentSavingsPlan, type SavingsPlanDraft,
  type SavingsTransaction,
} from "./goals";
import { PLANNER_BLOB_PATH, plannerSettingsFromDocument } from "./planner-blob";
import { recommendSavings, savingsRecommendationError } from "./recommendation";

const stalePlan = "Your finances changed. Get a fresh recommendation before saving.";
const idPattern = /^[a-zA-Z0-9_-]{16,100}$/;
const proofPattern = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
type Basis = ReturnType<typeof savingsRecommendationBasis>;

function requirePlanner(payload: unknown) {
  const settings = plannerSettingsFromDocument(payload);
  if (!settings) throw new ProtocolError(404, "Set up Savings on the web first.");
  return settings;
}

async function updatePlanner(operationId: string, update: (settings: PlannerSettings) => PlannerSettings | Promise<PlannerSettings>) {
  await modifyDocument(PLANNER_BLOB_PATH, async (row) => {
    const current = requirePlanner(row?.payload);
    const settings = await update(current);
    if (settings === current) return { save: null, value: null };
    const updatedAt = new Date(Math.max(Date.now(), row!.updatedAt.getTime() + 1));
    return { save: { payload: { updatedAt: updatedAt.toISOString(), settings }, updatedAt }, value: null };
  }, "ui", operationId);
}

function recordTransfer(settings: PlannerSettings, transfer: SavingsTransaction): PlannerSettings {
  const retirement = transfer.accountId === RETIREMENT_ACCOUNT_ID;
  const existing = (retirement ? settings.depositHistory : settings.goals.transactions).find(({ id }) => id === transfer.id);
  if (existing) {
    if (existing.amount !== transfer.amount || existing.date !== transfer.date || (existing.note ?? "") !== transfer.note
      || ("accountId" in existing && existing.accountId !== transfer.accountId))
      throw new ProtocolError(409, "This savings operation was already used.");
    return settings;
  }
  if (retirement) {
    if (!Number.isFinite(settings.balance)) throw new ProtocolError(400, "Check your retirement balance on the web.");
    const balance = savingsMoney(settings.balance + transfer.amount);
    if (transfer.amount < 0 && balance < 0)
      throw new ProtocolError(400, "You cannot withdraw more than this account's balance.");
    const { id, amount, date, note } = transfer;
    return { ...settings, balance, depositHistory: [{ id, amount, date, note, source: "manual" }, ...settings.depositHistory] };
  }
  try {
    return { ...settings, goals: recordSavingsTransaction(settings.goals, transfer) };
  } catch (error) {
    throw new ProtocolError(400, error instanceof Error ? error.message : "Check the account, date, and amount.");
  }
}

async function loadFinances() {
  const [spend, bills] = await Promise.all([loadSpendData(), readSubscriptionsData()]);
  const needsRates = bills.bills.some((bill) => !bill.paused && bill.currency && bill.currency !== "MNT");
  return [spend, needsRates ? await projectSubscriptions(bills) : bills] as const;
}

function planningBasis(settings: PlannerSettings, [spend, bills]: Awaited<ReturnType<typeof loadFinances>>, futureSalary?: number) {
  try {
    return savingsRecommendationBasis(settings, spend, bills, nowInTimeZone(settings.interestAccrualRules.timezone), futureSalary);
  } catch (error) {
    throw new ProtocolError(400, error instanceof Error ? error.message : "Could not prepare your savings plan.");
  }
}

function basisHash(basis: Basis) {
  return hash(JSON.parse(JSON.stringify(basis)));
}

function signDraft(secret: string, basis: string, recommendation: unknown, futureSalary?: number) {
  const signature = createHmac("sha256", secret)
    .update(canonical({ purpose: "desktop-savings-plan", basis, recommendation,
      ...(futureSalary === undefined ? {} : { futureSalary }) })).digest("hex");
  return `${basis}.${signature}`;
}

function draftSigningKey() {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new ProtocolError(502, savingsRecommendationError(new Error("ai_not_configured")));
  return key;
}

async function readBasis(futureSalary?: number) {
  const [row, finances] = await Promise.all([loadDocument(PLANNER_BLOB_PATH), loadFinances()]);
  return planningBasis(requirePlanner(row?.payload), finances, futureSalary);
}

async function suggest(secret: string, futureSalary?: number) {
  const basis = await readBasis(futureSalary);
  const fingerprint = await basisHash(basis);
  let result;
  try {
    result = await recommendSavings(basis.input, reportConfig().language);
  } catch (error) {
    throw new ProtocolError(502, savingsRecommendationError(error));
  }
  if (fingerprint !== await basisHash(await readBasis(futureSalary)))
    throw new ProtocolError(409, stalePlan);
  const recommendation: SavingsPlanDraft = JSON.parse(JSON.stringify(withRetirementImpact(result, basis)));
  return { recommendation, futureSalary, proof: signDraft(secret, fingerprint, recommendation, futureSalary) };
}

function verifiedDraft(draft: unknown, secret: string, futureSalary?: number) {
  const { recommendation, proof, futureSalary: draftSalary } = (draft ?? {}) as {
    recommendation?: SavingsPlanDraft; proof?: string; futureSalary?: number | null;
  };
  if (!recommendation || typeof proof !== "string" || !proofPattern.test(proof)
      || (draftSalary ?? undefined) !== futureSalary
      || !secretsMatch(proof, signDraft(secret, proof.slice(0, 64), recommendation, futureSalary)))
    throw new ProtocolError(400, "Get a fresh recommendation before saving.");
  return { recommendation, fingerprint: proof.slice(0, 64) };
}

async function saveSuggestion(operationId: string, draft: unknown, secret: string) {
  const { recommendation, fingerprint } = verifiedDraft(draft, secret);
  const finances = await loadFinances();
  await updatePlanner(operationId, async (settings) => {
    const saved = latestSavingsPlan(settings.goals, recommendation.cycleId);
    if (saved?.desktopOperationId === operationId) return settings;
    if (await basisHash(planningBasis(settings, finances)) !== fingerprint)
      throw new ProtocolError(409, stalePlan);
    return {
      ...settings,
      goals: setCurrentSavingsPlan(settings.goals, {
        ...recommendation, id: recommendation.cycleId, source: "ai", createdAt: new Date().toISOString(),
        desktopOperationId: operationId,
      }),
    };
  });
}

function checkedSalary(value: unknown) {
  if (!isSavingsAmount(value) || value < 0.01 || savingsMoney(value) !== value)
    throw new ProtocolError(400, "Enter a take-home salary greater than zero, with up to two decimal places.");
  return value;
}

export async function handleSavingsMobile(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!documentsConfigured()) return reply({ ok: false, error: "Storage is unavailable." }, 503);

  try {
    const raw = await request.text();
    if (raw.length > 256_000) throw new ProtocolError(413, "Savings request is too large.");
    let body;
    try { body = JSON.parse(raw); }
    catch { throw new ProtocolError(400, "Invalid savings request."); }

    if (body?.action === "suggest") {
      const futureSalary = body.futureSalary === undefined ? undefined : checkedSalary(body.futureSalary);
      return reply({ ok: true, draft: await suggest(draftSigningKey(), futureSalary) });
    }
    if (body?.action === "validate-future-plan") {
      const salary = checkedSalary(body.draft?.futureSalary);
      const { fingerprint } = verifiedDraft(body.draft, draftSigningKey(), salary);
      if (await basisHash(await readBasis(salary)) !== fingerprint)
        throw new ProtocolError(409, stalePlan);
      return reply({ ok: true });
    }
    const operationId = body?.operationId;
    if (typeof operationId !== "string" || !idPattern.test(operationId))
      throw new ProtocolError(400, "Invalid savings operation.");
    if (body.action === "transfer") {
      const { accountId, amount, date, note } = body;
      if (typeof accountId !== "string" || !accountId || accountId.length > 100
          || typeof amount !== "number" || !isSavingsAmount(Math.abs(amount)) || savingsMoney(amount) === 0
          || !isSavingsDate(date) || typeof note !== "string" || note.length > 240)
        throw new ProtocolError(400, "Check the account, date, and amount.");
      await updatePlanner(operationId, (settings) =>
        recordTransfer(settings, { id: operationId, accountId, amount: savingsMoney(amount), date, note }));
    } else if (body.action === "save-plan") {
      await saveSuggestion(operationId, body.draft, draftSigningKey());
    } else {
      throw new ProtocolError(400, "Invalid savings action.");
    }
    return reply({ ok: true });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    if (error instanceof RevisionConflict) return reply({ ok: false, error: error.message }, 409);
    console.error("Could not complete a desktop savings request", error instanceof Error ? error.name : "unknown");
    return reply({ ok: false, error: "Could not confirm the savings request. Try again when connected." }, 503);
  }
}
