import { createHash } from "node:crypto";
import { loadDocumentState, type StoredDocument } from "../db/storage";
import { normalizeAppData } from "../../modules/spend/lib/appData";
import { normalizePlannerSettings } from "../../modules/savings/lib/defaults";
import { normalizeSubscriptionsData } from "../../modules/subscriptions/lib/types";
import { exchangeRateService } from "../fx/repository";
import { convert } from "../fx/service";
import type { ReportSources, SourceInfo } from "./types";

const paths = ["spend/data.json", "state/planner.json", "subscriptions/data.json"];
export const factsHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const unwrap = (v: unknown): Record<string, unknown> | null => object(v) ? object(v.data) ? v.data : v : null;

function metadata(pathname: string, row: StoredDocument | null): SourceInfo {
  return { pathname, status: !row ? "missing" : row.deleted ? "deleted" : "present",
    version: row ? factsHash({ version: row.version, updatedAt: row.updatedAt, deleted: row.deleted, payload: row.payload }) : "missing",
    updatedAt: row?.updatedAt.toISOString() ?? null };
}

/** Read accepted heads twice; no convenience loader may turn a failed read into defaults. */
export async function readReportSources(read = loadDocumentState): Promise<ReportSources> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = await Promise.all(paths.map(path => read(path)));
    const sources = rows.map((row, i) => metadata(paths[i]!, row));
    const check = await Promise.all(paths.map(path => read(path)));
    if (check.some((row, i) => metadata(paths[i]!, row).version !== sources[i]!.version)) continue;
    const rawSpend = rows[0] && !rows[0].deleted ? unwrap(rows[0].payload) : null;
    if (!rawSpend || !Array.isArray(rawSpend.expenses) || !object(rawSpend.budget) || !object(rawSpend.settings)) {
      throw new Error("finance_source_unavailable:spend");
    }
    const rawPlanner = rows[1] && !rows[1].deleted && object(rows[1].payload) ? rows[1].payload.settings : null;
    const rawBills = rows[2] && !rows[2].deleted ? unwrap(rows[2].payload) : null;
    if (sources[1]!.status === "present" && (!object(rawPlanner) || !Array.isArray(rawPlanner.depositHistory) || typeof rawPlanner.balance !== "number")) {
      throw new Error("finance_source_invalid:savings");
    }
    if (sources[2]!.status === "present" && (!rawBills || !Array.isArray(rawBills.bills) || !Array.isArray(rawBills.payments))) {
      throw new Error("finance_source_invalid:bills");
    }
    const warnings = sources.filter(s => s.status !== "present").map(s => `${s.pathname}: ${s.status}; corresponding figures are unavailable.`);
    const spend = normalizeAppData(rawSpend);
    const savings = rawPlanner ? normalizePlannerSettings(rawPlanner) : null;
    let bills = rawBills ? normalizeSubscriptionsData(rawBills) : null;
    if (bills) {
      const currencies = [...new Set(bills.bills.map(b => b.currency ?? "MNT").filter(c => c !== "MNT"))];
      if (currencies.length) {
        try {
          const rates = await exchangeRateService.rates(currencies);
          bills = { ...bills, bills: bills.bills.map(b => {
            const rate = rates.find(r => r.baseCurrency === b.currency);
            return { ...b, conversion: rate ? convert(b.amount, rate) : undefined };
          }) };
        } catch { warnings.push("Upcoming foreign bill conversions unavailable; excluded from combined totals."); }
      }
    }
    const taxReceipts = new Set([...spend.expenses, ...spend.archives.flatMap(a => a.expenses)].map(e => e.selfTaxReceiptId));
    if (savings?.depositHistory.some(row => row.selfTaxTransfer && !taxReceipts.has(row.id))) {
      warnings.push("A savings transfer may still be synchronizing; cross-document totals are qualified.");
    }
    return { spend, savings, bills, sources, warnings };
  }
  throw new Error("finance_sources_changed_during_read");
}
