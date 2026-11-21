export const AI_DATA_PATH = "ai/data.json";

export type SavedFinanceOverview = {
  id: string;
  createdAt: string;
  start: string;
  cutoff: string;
  timezone: string;
  sections: { title: string; paragraphs: string[] }[];
  reportText: string;
};

export type AiData = { overview: SavedFinanceOverview | null };

export function emptyAiData(): AiData {
  return { overview: null };
}

export function normalizeAiData(raw: unknown): AiData {
  const overview = (raw as Partial<AiData> | null)?.overview;
  if (!overview || typeof overview.id !== "string" ||
    !Number.isFinite(Date.parse(overview.createdAt)) || !Number.isFinite(Date.parse(overview.cutoff)) ||
    typeof overview.start !== "string" || !Number.isFinite(Date.parse(`${overview.start}T00:00:00Z`)) ||
    typeof overview.timezone !== "string" ||
    typeof overview.reportText !== "string" || !Array.isArray(overview.sections) ||
    !overview.sections.every(section => section && typeof section.title === "string" &&
      Array.isArray(section.paragraphs) && section.paragraphs.every(text => typeof text === "string"))) {
    return emptyAiData();
  }
  return { overview };
}
