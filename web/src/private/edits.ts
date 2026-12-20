import { validateSalaryLogs, validateSalaryTransition } from "../modules/spend/lib/salary-logs";
import { patchShadowDocument } from "../lib/shadow-write";
import type { Edit, Rows } from "./store";

// The frame can request changes only to these registered module documents.
// It has no access to keys, the SMS inbox, receipts or the encrypted history.
const editable = new Set([
  "spend/data.json", "spend/logs.json", "spend/salary-logs.json", "spend/steam-wishlist.json",
  "state/planner.json", "subscriptions/data.json", "status/data.json", "electricity/data.json",
  "life-inbox/data.json", "finance/data.json", "notes/data.json", "movies/data.json", "gaming/data.json", "fasting/data.json",
]);

export function editWorkspace(rows: Rows, changes: Edit[], stamp: string): Rows {
  const edits = new Map(changes.map(edit => [edit.path, edit]));
  if (!edits.size || edits.size !== changes.length) throw new Error("invalid_shadow");
  const result: Rows = rows.map(([path, text]) => {
    const edit = edits.get(path);
    if (!edit) return [path, text];
    if (!editable.has(path) || !edit.after || typeof edit.after !== "object" || Array.isArray(edit.after))
      throw new Error("invalid_shadow");
    if (path === "spend/salary-logs.json") {
      const raw = text && JSON.parse(text);
      validateSalaryTransition(validateSalaryLogs(raw?.data ?? raw ?? { entries: [] }), validateSalaryLogs(edit.after));
    }
    edits.delete(path);
    const field = path === "state/planner.json" ? "settings" : "data";
    if (text === null) return [path, JSON.stringify({ updatedAt: stamp, [field]: edit.after })];
    return [path, patchShadowDocument(text, edit.before, edit.after, stamp, field)];
  });
  if (edits.size) throw new Error("invalid_shadow");
  return result;
}
