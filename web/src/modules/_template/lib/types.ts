export type TemplateData = {
  version: 1;
  updatedAt: string;
  items: string[];
};

export function createDefaultTemplateData(): TemplateData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: [],
  };
}

export function normalizeTemplateData(raw: unknown): TemplateData {
  const base = createDefaultTemplateData();
  if (!raw || typeof raw !== "object") return base;
  const data = raw as Partial<TemplateData>;
  return {
    version: 1,
    updatedAt:
      typeof data.updatedAt === "string" ? data.updatedAt : base.updatedAt,
    items: Array.isArray(data.items)
      ? data.items.filter((x): x is string => typeof x === "string")
      : [],
  };
}
