import type { SaveContext } from "@/lib/coordinator-client";
import { loadDocument, saveDocument } from "@/lib/db/storage";
import { normalizeAppData } from "@/modules/spend/lib/appData";
import { createDefaultAppData, type AppData } from "@/modules/spend/types";
import { SPEND_BLOB_PATH } from "./paths";

export { SPEND_BLOB_PATH };

type SpendEnvelope = {
  updatedAt: string;
  data: unknown;
};

export function spendDataFromDocument(payload: unknown): AppData {
  if (!payload || typeof payload !== "object") return createDefaultAppData();
  const parsed = payload as Partial<SpendEnvelope>;
  if (parsed.data !== undefined) return normalizeAppData(parsed.data);
  return normalizeAppData(parsed);
}

export async function loadSpendData(): Promise<AppData> {
  const row = await loadDocument(SPEND_BLOB_PATH);
  if (!row) return createDefaultAppData();
  return spendDataFromDocument(row.payload);
}

export async function saveSpendData(data: AppData, context?: SaveContext): Promise<string> {
  const updatedAt = new Date();
  const envelope: SpendEnvelope = {
    updatedAt: updatedAt.toISOString(),
    data,
  };
  await saveDocument(SPEND_BLOB_PATH, envelope, updatedAt, context);
  return envelope.updatedAt;
}
