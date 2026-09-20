import { loadDocument } from "@/lib/db/storage";
import {
  createDefaultSettings,
  normalizePlannerSettings,
  type PlannerSettings,
} from "./defaults";

const PLANNER_BLOB_PATH = "state/planner.json";

type PlannerEnvelope = {
  updatedAt: string;
  settings: PlannerSettings;
};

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
