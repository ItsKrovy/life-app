import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

/**
 * One personal-life feature (spend, savings, fasting, …).
 *
 * Adding a module is: create `src/modules/<id>/`, export a `LifeModule`,
 * and append it to `src/modules/registry.ts`. The hub routes `/<id>` and
 * any `/<id>/…` subpath automatically.
 */
export type ModulePageProps = {
  /** Path after `/<id>`. `/spend/expenses` → `["expenses"]`. */
  segments: string[];
};

export type ModuleNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export type LifeModule = {
  /** URL segment and blob namespace. Lowercase, hyphenated. */
  id: string;
  title: string;
  /** Sidebar / mobile label. Defaults to `title`. */
  shortTitle?: string;
  description: string;
  href: string;
  icon: LucideIcon;
  /** Home-card accent, e.g. `"emerald"` or `"sky"`. */
  accent: "emerald" | "sky" | "amber" | "violet" | "rose" | "teal";
  /** Storage pathname prefix this module owns. Never write outside it. */
  blobPrefix: string;
  Page: ComponentType<ModulePageProps>;
  /** Optional home-hub card. Keep it small and read-only. */
  Widget?: ComponentType;
  /** Optional secondary nav rendered inside the module page. */
  nav?: ModuleNavItem[];
  /** Load this module's cloud document. Called once by the hub shell. */
  hydrate?: () => Promise<void>;
};

export const RESERVED_MODULE_IDS = new Set([
  "login",
  "api",
  "favicon.ico",
  "sw.js",
  "manifest.webmanifest",
  "icons",
]);
