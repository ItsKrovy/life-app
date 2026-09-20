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
import { subscriptionsModule } from "@/modules/subscriptions/module";
import { savingsModule } from "@/modules/savings/module";
import { spendModule } from "@/modules/spend/module";
import { RESERVED_MODULE_IDS, type LifeModule } from "@/modules/types";

export const modules: LifeModule[] = [
  spendModule,
  savingsModule,
  subscriptionsModule,
  // import { fastingModule } from "@/modules/fasting/module"
  // fastingModule,
];

const byId = new Map(modules.map((m) => [m.id, m]));

export function getModule(id: string): LifeModule | undefined {
  if (RESERVED_MODULE_IDS.has(id)) return undefined;
  return byId.get(id);
}

export function listModules(): LifeModule[] {
  return modules;
}

export async function hydrateAllModules(): Promise<void> {
  await Promise.all(modules.map((m) => m.hydrate?.() ?? Promise.resolve()));
}
