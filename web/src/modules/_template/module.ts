import { Sparkles } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { TemplatePage } from "./page";
import { TemplateWidget } from "./widget";
import { templateStore } from "./lib/store";

/**
 * Do not add this to the registry as-is.
 * Copy the folder, rename ids/paths, then register the copy.
 */
export const templateModule: LifeModule = {
  id: "template",
  title: "Шүлэг",
  description: "Стартер модуль. Энэ хавтасыг хуулбарлаж, бүртгэхгүй байх.",
  href: "/template",
  icon: Sparkles,
  accent: "violet",
  blobPrefix: "template/",
  Page: TemplatePage,
  Widget: TemplateWidget,
  hydrate: () => templateStore.hydrate(),
};
