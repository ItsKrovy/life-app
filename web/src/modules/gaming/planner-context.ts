import { createContext, useContext } from "react";
import { commanderActions, gearingActions } from "./lib/store";
import type { PlannerKind } from "./lib/types";

export const planners = {
  commanders: {
    kind: "commanders" as const, actions: commanderActions, subject: "commander", plural: "commanders",
    nameLabel: "Commander name", noteLabel: "Commander note", historyLabel: "Maxed commanders",
    notePlaceholder: "Skill goals, pairings, or sculptures to save…",
    reminderLabel: "Pairing reminder", remindersLabel: "Pairing reminders",
    reminderPlaceholder: "e.g. Pair Sun Tzu with Joan of Arc",
  },
  gearing: {
    kind: "gearing" as const, actions: gearingActions, subject: "gear item", plural: "gear items",
    nameLabel: "Gear name", noteLabel: "Gear note", historyLabel: "Maxed gear",
    notePlaceholder: "Materials, blueprints, refinements, or commander loadouts…",
    reminderLabel: "Gear reminder", remindersLabel: "Gear reminders",
    reminderPlaceholder: "e.g. Save materials for the next equipment set",
  },
} satisfies Record<PlannerKind, object>;

export const PlannerContext = createContext<(typeof planners)[PlannerKind]>(planners.commanders);
export const usePlanner = () => useContext(PlannerContext);

export function plannerId(kind: PlannerKind, id: string) {
  return kind === "commanders" ? id : `gearing-${id}`;
}
