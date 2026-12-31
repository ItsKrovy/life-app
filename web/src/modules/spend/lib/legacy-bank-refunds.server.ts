import { coordinatorRequest, readCoordinated, RevisionConflict, type SaveContext } from "@/lib/coordinator-client";
import { sameJson } from "@/lib/merge";
import { matches, type Receipt } from "@/lib/storage-protocol";
import { createDefaultAppData, type AppData } from "../types";
import { normalizeAppData } from "./appData";
import { SPEND_BLOB_PATH } from "./paths";

function claims(data: AppData) {
  const rows = [...data.expenses, ...data.archives.flatMap(archive => archive.expenses)];
  return {
    purchases: new Map(rows.filter(row => row.smsKey).map(row => [row.smsKey, row.id])),
    receipts: new Map(data.bankTransactions?.map(row => [row.id, row])),
  };
}

/** Old clearAllData writes a normalized, empty default document without the new field. */
function isLegacyReset(incoming: Partial<AppData>) {
  if (incoming.version !== 1 || !incoming.updatedAt || !incoming.budget
      || incoming.bankTransactions?.length !== 0 || incoming.expenses?.length !== 0
      || incoming.archives?.length !== 0 || incoming.revenue?.entries?.length !== 0) return false;
  const defaults = normalizeAppData(createDefaultAppData());
  defaults.updatedAt = incoming.updatedAt;
  defaults.budget.updatedAt = incoming.budget.updatedAt;
  return sameJson(normalizeAppData(incoming), defaults);
}

/** An older browser drops unknown collections during normalization, even on an unrelated save. */
export function preserveLegacyBankRefunds(incoming: object, previous: unknown) {
  if ("bankRefundLinks" in incoming || !(previous as AppData | undefined)?.bankRefundLinks?.length) return incoming;
  const before = normalizeAppData(previous);
  const links = before.bankRefundLinks;
  if (!links?.length || isLegacyReset(incoming)) return incoming;
  const value = { ...incoming, bankRefundLinks: links };
  // Reuse the normalizer's checks for manual refunds, recovery, betting, transfers and missing receipts.
  const after = normalizeAppData(value);
  const old = claims(before);
  const next = claims(after);
  if (after.bankRefundLinks?.length !== links.length || links.some(({ id, creditId }) =>
    old.purchases.get(id) !== next.purchases.get(id)
    || !sameJson(old.receipts.get(id), next.receipts.get(id))
    || !sameJson(old.receipts.get(creditId), next.receipts.get(creditId))))
    throw new Error("Буцаалттай холбосон гүйлгээ өөрчлөгдсөн байна. Хуудсаа дахин ачаална уу.");
  return value;
}

export async function prepareLegacyBankRefundWrite(incoming: object, context: SaveContext) {
  let head = await readCoordinated(SPEND_BLOB_PATH);
  if (!matches(head, context.expected)) {
    // A retry after a lost acknowledgement must recreate its original commit, even after a later unlink.
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(SPEND_BLOB_PATH)}&operationId=${encodeURIComponent(context.operationId)}`,
    );
    if (!receipt) throw new RevisionConflict();
    head = receipt.snapshot;
  }
  const previous = (head.payload as { data?: unknown } | null)?.data ?? head.payload;
  return preserveLegacyBankRefunds(incoming, previous);
}
