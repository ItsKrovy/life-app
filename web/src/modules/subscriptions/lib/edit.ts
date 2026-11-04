import { sameJson } from "@/lib/merge";
import type { Bill } from "./types";

/** Keep fields refreshed by SMS or payment while the user had the editor open. */
export function applyBillEdit(original: Bill, edited: Bill, current: Bill): Bill {
  const result = { ...current };
  const keys = new Set([...Object.keys(original), ...Object.keys(edited)] as (keyof Bill)[]);
  for (const key of keys) {
    if (!sameJson(original[key], edited[key])) Object.assign(result, { [key]: edited[key] });
  }
  if (result.electricityAccountCode !== current.electricityAccountCode) delete result.electricityReading;
  return result;
}
