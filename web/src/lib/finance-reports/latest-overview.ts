import { AI_DATA_PATH, emptyAiData, normalizeAiData, type SavedFinanceOverview } from "@/modules/ai/lib/types";
import { modifyDocument } from "../db/storage";
import { resolveClaim } from "./ai";
import type { ReportRun } from "./types";

export function overviewEnvelope(run: ReportRun | null) {
  if (!run?.rendered || !run.facts) {
    return { updatedAt: new Date(0).toISOString(), data: emptyAiData() };
  }
  const { overview: ai, facts, period } = run;
  const sections = ai ? [
    { title: "Overview", claims: ai.overview },
    { title: "What went well", claims: ai.wins },
    { title: "Needs attention", claims: ai.concerns },
    { title: "Recommended actions", claims: ai.actions },
  ].filter(({ claims }) => claims.length).map(({ title, claims }) => ({
    title,
    paragraphs: claims.map(claim => resolveClaim(claim, facts)),
  })) : [];
  const overview: SavedFinanceOverview = {
    id: run.id,
    createdAt: run.createdAt,
    start: period.start,
    cutoff: period.cutoff,
    timezone: period.timezone,
    sections,
    reportText: run.rendered.text,
  };
  return { updatedAt: run.createdAt, data: { overview } };
}

export async function saveLatestOverview(run: ReportRun) {
  const payload = overviewEnvelope(run);
  const next = payload.data.overview;
  if (!next) return;

  await modifyDocument(AI_DATA_PATH, current => {
    const previous = normalizeAiData((current?.payload as { data?: unknown } | undefined)?.data).overview;
    const newerSaved = previous && (previous.createdAt > next.createdAt ||
      (previous.createdAt === next.createdAt && previous.id >= next.id));
    return {
      save: newerSaved ? null : { payload, updatedAt: new Date(next.createdAt) },
      value: undefined,
    };
  }, "system", `finance-overview-${run.id}`);
}
