import { refreshFromPhone } from "@/modules/spend/lib/refresh-balance.server";
import { handleBankSwitch } from "@/modules/spend/lib/bank-switch.server";
import { bankRefundOptions } from "@/modules/spend/lib/bank-refund";
import { handleBankRefund } from "@/modules/spend/lib/bank-refund.server";
import { handleDesktopMobile } from "@/modules/desktop/lib/service.server";
import { createFileRoute } from "@tanstack/react-router";
import { coordinatorEnabled, documentsConfigured } from "@/lib/coordinator-client";
import { authPilotEnabled, authorizeDevice } from "@/lib/auth-v2.server";
import { loadDocument } from "@/lib/db/storage";
import { ELECTRICITY_DATA_PATH } from "@/lib/storage-protocol";
import { meterReminderState } from "@/modules/electricity/lib/cycle-calendar";
import { normalizeElectricityData } from "@/modules/electricity/lib/types";
import {
  calendarDateInTimeZone,
  nowInTimeZone,
  resolveTimeZone,
} from "@/lib/timezone";
import { loadPlannerSettings } from "@/modules/savings/lib/planner-blob";
import { handleSavingsMobile } from "@/modules/savings/lib/mobile.server";
import { loadActionLogs } from "@/modules/spend/lib/action-log-blob";
import { buildMobileSnapshot } from "@/modules/spend/lib/mobile-snapshot";
import { salaryIncomeRate } from "@/modules/finance/lib/salary-income-rate";
import { handleSalaryMobile } from "@/modules/spend/lib/salary-mobile.server";
import { salaryLogsSnapshot } from "@/modules/spend/lib/salary-log-blob";
import { realtimePublicConfig } from "@/modules/spend/lib/realtime";
import { ingestIncomingSms } from "@/modules/spend/lib/incoming-sms";
import type { IncomingSms } from "@/modules/spend/lib/sms";
import { handleGoldHeads, loadGoldHeads } from "@/modules/gaming/lib/gold-heads.server";
import { handleSteamWishlistMobile, loadSteamWishlist } from "@/modules/spend/lib/steam-wishlist.server";
import { canEditExpenseCategory, canEditTransactionCategory, handleExpenseCategory } from "@/modules/spend/lib/expense-category.server";
import { handleExpenseWrite } from "@/modules/spend/lib/expense-create.server";
import { canEditExpenseSource } from "@/modules/spend/types";
import { loadSpendData } from "@/modules/spend/lib/spend-blob";
import { lifetimeExpenses } from "@/modules/spend/lib/archive";
import { canAllocateExpense, usedSavingsReceipts } from "@/modules/spend/lib/finance-allocation";
import { handleFinanceAllocation } from "@/modules/spend/lib/finance-allocation.server";

import { loadHeaterSchedule } from "@/modules/status/lib/blob";
import { handleHeaterMobile } from "@/modules/status/lib/service.server";
import { loadSubscriptionsData } from "@/modules/subscriptions/lib/blob";
import { billEditing, handleBillsMobile } from "@/modules/subscriptions/lib/mobile.server";
import { handleExpenseBillPayment } from "@/modules/subscriptions/lib/expense-payment.server";
import { isBillLinkableExpense } from "@/modules/spend/lib/link-expense-bill";
import { handleQuickCommandMobile } from "@/lib/quick-command/http.server";
import { handleLifeInboxMobile } from "@/modules/life-inbox/lib/http.server";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

async function authorize(request: Request): Promise<Response | null> {
  const result = await authorizeDevice(request, { legacyMissing: "unavailable" });
  if (result === "allowed") return null;
  if (result === "denied") return json({ error: "unauthorized" }, 401);
  return json({ error: authPilotEnabled() && request.headers.has("authorization")
    ? "Authentication unavailable" : "MOBILE_SECRET not set" }, 503);
}

function requestTimeZone(request: Request): string {
  const url = new URL(request.url);
  return resolveTimeZone(
    request.headers.get("x-timezone") ?? url.searchParams.get("tz"),
  );
}

async function snapshotResponse(request: Request) {
  if (!documentsConfigured()) {
    return json({ error: "Database not configured" }, 503);
  }
  try {
    const workspace = new URL(request.url).searchParams.get("workspace") === "1";
    const timeZone = requestTimeZone(request);
    const instant = new Date();
    const now = nowInTimeZone(timeZone, instant);
    const [spend, savings, actionLog, subscriptions, heater, salaryLogs, steamWishlist, electricity, goldHeads] =
      await Promise.all([
        loadSpendData(),
        loadPlannerSettings(),
        loadActionLogs(),
        loadSubscriptionsData(),
        loadHeaterSchedule(),
        salaryLogsSnapshot(workspace),
        loadSteamWishlist().catch((error: unknown) => {
          console.error("Unable to load the Steam wishlist for mobile", error);
          return null;
        }),
        loadDocument(ELECTRICITY_DATA_PATH).then(row => {
          const payload = row?.payload;
          const data = payload && typeof payload === "object" && "data" in payload ? payload.data : payload;
          return meterReminderState(normalizeElectricityData(data));
        }).catch((error: unknown) => {
          console.error("Unable to load the electricity meter for mobile", error);
          return undefined;
        }),
        workspace ? loadGoldHeads().catch(() => undefined) : undefined,
      ]);
    const snapshot = buildMobileSnapshot({
      spend,
      savings,
      now,
      generatedAt: instant,
      includeAccountNumbers: workspace,
      actionLog,
      subscriptions,
    });
    const coordinatedEditing = coordinatorEnabled();
    const enableBillPayments = coordinatedEditing && snapshot.currency === "MNT";
    const linkable = new Set(enableBillPayments ? spend.expenses.filter(isBillLinkableExpense).map(row => row.id) : []);
    const sourceEditable = new Set(coordinatedEditing ? spend.expenses.filter(canEditExpenseSource).map(row => row.id) : []);
    const allocationRows = new Map(lifetimeExpenses(spend).map(row => [row.id, row]));
    const usedReceipts = usedSavingsReceipts(spend);
    const refunds = bankRefundOptions(spend);
    return json({
      ...snapshot,
      capabilities: { expenseCreate: coordinatedEditing ? 1 : 0, expenseSource: coordinatedEditing ? 1 : 0, financeAllocation: 1, loanSettlement: 1 },
      bills: snapshot.bills && { ...snapshot.bills,
        editing: coordinatedEditing ? billEditing(subscriptions, enableBillPayments, workspace) : undefined },
      spend: {
        ...snapshot.spend,
        expenses: snapshot.spend.expenses.map(expense => ({
          ...expense, categoryEditable: coordinatedEditing && canEditExpenseCategory(expense),
        })),
        transactions: snapshot.spend.transactions.map(row => {
          const expense = !row.bankOnly && row.bank?.direction !== "income" ? allocationRows.get(row.id) : undefined;
          const refund = row.bank && refunds.get(row.bank.id);
          return {
            ...row, categoryEditable: coordinatedEditing && canEditTransactionCategory(row),
            refundLinkable: coordinatedEditing && refund?.eligible ? true : undefined,
            refundPartnerId: refund?.partner?.id,
            refundLinkedAt: refund?.linkedAt,
            refundUnlinkable: coordinatedEditing && refund?.partner ? true : undefined,
            sourceEditable: !row.bank && sourceEditable.has(row.id) ? true : undefined,
            billLinkable: !!expense && linkable.has(row.id) ? true : undefined,
            loanLinkable: !!expense && canAllocateExpense(expense, "loan", usedReceipts) ? true : undefined,
            savingsLinkable: !!expense && !!savings && snapshot.currency === "MNT" && canAllocateExpense(expense, "savings", usedReceipts) ? true : undefined,
            loanId: expense?.financeAllocation?.kind === "loan" ? expense.financeAllocation.targetId : undefined,
            savingsAccountId: expense?.financeAllocation?.kind === "savings" ? expense.financeAllocation.targetId : undefined,
          };
        }),
      },
      heater,
      salaryLogs: workspace && salaryLogs
        ? { ...salaryLogs, incomeRate: salaryIncomeRate(subscriptions.fxStatus?.incomeRate) }
        : salaryLogs,
      electricity: electricity === null ? { startedOn: null, latestReading: null } : electricity,
      goldHeads,
      steamWishlist: steamWishlist ? {
        items: steamWishlist.items,
        usdToMntRate: subscriptions.fxStatus?.rates?.find((rate) => rate.baseCurrency === "USD")?.rate ?? null,
        canEdit: true,
      } : undefined,
      timeZone,
      calendarDate: calendarDateInTimeZone(timeZone, instant),
      realtime: realtimePublicConfig(),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Зураг авалтыг ачаалалгүй байна";
    return json({ error: message }, 500);
  }
}

export const Route = createFileRoute("/api/kotlin")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const denied = await authorize(request);
        if (denied) return denied;
        if (new URL(request.url).searchParams.get("module") === "status")
          return handleHeaterMobile(request);
        if (new URL(request.url).searchParams.get("module") === "quick-command")
          return handleQuickCommandMobile(request);
        if (new URL(request.url).searchParams.get("module") === "life-inbox")
          return handleLifeInboxMobile(request);
        if (new URL(request.url).searchParams.has("module")) return json({ error: "Unknown module" }, 404);
        return snapshotResponse(request);
      },
      POST: async ({ request }) => {
        const denied = await authorize(request);
        if (denied) return denied;
        if (new URL(request.url).searchParams.get("module") === "status")
          return handleHeaterMobile(request);
        if (new URL(request.url).searchParams.get("module") === "quick-command")
          return handleQuickCommandMobile(request);
        if (new URL(request.url).searchParams.get("module") === "life-inbox")
          return handleLifeInboxMobile(request);
        if (new URL(request.url).searchParams.get("module") === "expense-category")
          return handleExpenseCategory(request);
        if (new URL(request.url).searchParams.get("module") === "refresh-balance") {
          if (request.headers.has("origin")) return json({ ok: false }, 401);
          try {
            const result = await refreshFromPhone();
            return json(result, result.ok ? 200 : 503);
          } catch { return json({ ok: false }, 503); }
        }
        if (new URL(request.url).searchParams.get("module") === "bank-switch")
          return handleBankSwitch(request);
        if (new URL(request.url).searchParams.get("module") === "bank-refund")
          return handleBankRefund(request);
        if (new URL(request.url).searchParams.get("module") === "expense-create")
          return handleExpenseWrite(request, "create");
        if (new URL(request.url).searchParams.get("module") === "expense-source")
          return handleExpenseWrite(request, "source");
        if (new URL(request.url).searchParams.get("module") === "finance-allocation")
          return handleFinanceAllocation(request);
        if (new URL(request.url).searchParams.get("module") === "bills")
          return handleBillsMobile(request);
        if (new URL(request.url).searchParams.get("module") === "expense-bill-payment")
          return handleExpenseBillPayment(request);
        if (new URL(request.url).searchParams.get("module") === "salary-logs")
          return handleSalaryMobile(request);
        if (new URL(request.url).searchParams.get("module") === "gold-heads")
          return handleGoldHeads(request);
        if (new URL(request.url).searchParams.get("module") === "steam-wishlist")
          return handleSteamWishlistMobile(request);
        if (new URL(request.url).searchParams.get("module") === "savings")
          return handleSavingsMobile(request);
        if (new URL(request.url).searchParams.get("module") === "desktop")
          return handleDesktopMobile(request);
        const module = new URL(request.url).searchParams.get("module");
        if (module && module !== "sms-relay") return json({ error: "Unknown module" }, 404);
        if (!documentsConfigured()) {
          return json({ error: "Database not configured" }, 503);
        }
        let body: IncomingSms;
        try {
          body = (await request.json()) as IncomingSms;
        } catch {
          return json({ error: "invalid json" }, 400);
        }
        try {
          const now = nowInTimeZone(requestTimeZone(request));
          const source = module === "sms-relay" &&
            authPilotEnabled() && request.headers.has("authorization") ? "relay" : "balance-refresh";
          const ingested = await ingestIncomingSms(body, now, source);
          return json(ingested.json, ingested.status);
        } catch {
          return json({ error: "SMS-г хэрэгжүүлэхгүй байна" }, 500);
        }
      },
    },
  },
});
