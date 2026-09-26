import { loadDocument, modifyDocument } from "@/lib/db/storage";
import {
  parseLifetimeCache,
  type LifetimeCache,
} from "./lifetime-cache";
import { SPEND_SUMMARY_PATH } from "./paths";

export { SPEND_SUMMARY_PATH };

type SummaryEnvelope = {
  updatedAt: string;
  data: unknown;
};

export async function loadLifetimeCache(): Promise<LifetimeCache | null> {
  const row = await loadDocument(SPEND_SUMMARY_PATH);
  if (!row) return null;
  const parsed = row.payload as Partial<SummaryEnvelope>;
  if (parsed && typeof parsed === "object" && parsed.data !== undefined) {
    return parseLifetimeCache(parsed.data);
  }
  return parseLifetimeCache(parsed);
}

export async function saveLifetimeCache(
  cache: LifetimeCache,
): Promise<string> {
  const updatedAt = new Date();
  const envelope: SummaryEnvelope = {
    updatedAt: updatedAt.toISOString(),
    data: cache,
  };
  await modifyDocument(SPEND_SUMMARY_PATH, row => {
    const previous = row ? parseLifetimeCache((row.payload as SummaryEnvelope)?.data) : null;
    return { save: previous && previous.generatedAt > cache.generatedAt ? null : { payload: envelope, updatedAt }, value: undefined };
  });
  return envelope.updatedAt;
}
