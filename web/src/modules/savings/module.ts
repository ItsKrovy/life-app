import { PiggyBank } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { SavingsPage } from "@/modules/savings/page";
import { SavingsWidget } from "@/modules/savings/widget";
import { hydratePlannerFromCloud } from "@/modules/savings/lib/planner-store";

export const savingsModule: LifeModule = {
  id: "savings",
  title: "Savings",
  description: "Savings accounts, monthly recommendations, and retirement projections.",
  href: "/savings",
  icon: PiggyBank,
  accent: "sky",
  blobPrefix: "state/",
  Page: SavingsPage,
  Widget: SavingsWidget,
  hydrate: () => hydratePlannerFromCloud(),
};
