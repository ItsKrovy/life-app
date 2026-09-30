import { loadDocument, modifyDocument } from "@/lib/db/storage";
import {
  createDefaultSettings,
  normalizePlannerSettings,
  type PlannerSettings,
} from "./defaults";
import { accrueNightlyInterest, type NightlyInterestResult } from "./nightly-interest";

const PLANNER_BLOB_PATH = "state/planner.json";

type PlannerEnvelope = {
  updatedAt: string;
  settings: PlannerSettings;
};

type SavedPlannerInterestResult =
  | Omit<NightlyInterestResult, "settings">
  | { status: "missing"; accrualDate: string; amountAdded: 0 };

export async function loadPlannerSettings(): Promise<PlannerSettings | null> {
  try {
    const row = await loadDocument(PLANNER_BLOB_PATH);
    if (!row) return null;
    const parsed = row.payload as Partial<PlannerEnvelope>;
    if (!parsed?.settings || !parsed?.updatedAt) {
      return null;
    }
    return normalizePlannerSettings({
      ...createDefaultSettings(),
      ...parsed.settings,
      foreseeScenarios: parsed.settings.foreseeScenarios ?? [],
      depositHistory: parsed.settings.depositHistory ?? [],
    });
  } catch {
    return null;
  }
}

export async function accrueSavedPlannerInterest(
  accrualDate: string,
  instant = new Date(),
): Promise<SavedPlannerInterestResult> {
  return modifyDocument<SavedPlannerInterestResult>(PLANNER_BLOB_PATH, (row) => {
    if (!row) {
      return {
        save: null,
        value: { status: "missing" as const, accrualDate, amountAdded: 0 as const },
      };
    }
    const parsed = row.payload as Partial<PlannerEnvelope>;
    if (!parsed.settings || !parsed.updatedAt) {
      return {
        save: null,
        value: { status: "missing" as const, accrualDate, amountAdded: 0 as const },
      };
    }
    const settings = normalizePlannerSettings(parsed.settings);
    const result = accrueNightlyInterest(settings, accrualDate, instant.toISOString());
    const { settings: nextSettings, ...value } = result;
    return {
      save: result.status === "accrued"
        ? {
            payload: { updatedAt: instant.toISOString(), settings: nextSettings },
            updatedAt: instant,
          }
        : null,
      value,
    };
  });
}
