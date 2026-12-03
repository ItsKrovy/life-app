/**
 * THE file to edit when adding a personal-life module.
 *
 * Steps (also in AGENTS.md):
 *  1. Copy `src/modules/_template/` → `src/modules/<id>/`
 *  2. Fill in `module.ts` (id, title, icon, blobPrefix, Page, optional Widget)
 *  3. Import it here and append to `modules`
 *
 * The hub then serves `/<id>` (and `/<id>/…`) with no new route files.
 */
import { fastingModule } from "@/modules/fasting/module";
import { subscriptionsModule } from "@/modules/subscriptions/module";
import { savingsModule } from "@/modules/savings/module";
import { spendModule } from "@/modules/spend/module";
import { RESERVED_MODULE_IDS, type LifeModule } from "@/modules/types";

import { financeModule } from "@/modules/finance/module";
import { aiModule } from "@/modules/ai/module";
import { gamingModule } from "@/modules/gaming/module";
import { moviesModule } from "@/modules/movies/module";
import { koreanModule } from "@/modules/korean/module";
import { notesModule } from "@/modules/notes/module";
import { statusModule } from "@/modules/status/module";
import { electricityModule } from "@/modules/electricity/module";
import { lifeInboxModule } from "@/modules/life-inbox/module";

export const modules: LifeModule[] = [
  financeModule,
  statusModule,
  koreanModule,
  moviesModule,
  spendModule,
  savingsModule,
  subscriptionsModule,
  notesModule,
  fastingModule,
  gamingModule,
  aiModule,
  electricityModule,
  lifeInboxModule,
];

const byId = new Map(modules.map((m) => [m.id, m]));

export function getModule(id: string): LifeModule | undefined {
  if (RESERVED_MODULE_IDS.has(id)) return undefined;
  return byId.get(id);
}

export function listModules(): LifeModule[] {
  return [financeModule, statusModule];
}

export async function hydrateAllModules(): Promise<void> {
  await Promise.all(modules.map((m) => m.hydrate?.() ?? Promise.resolve()));
}
