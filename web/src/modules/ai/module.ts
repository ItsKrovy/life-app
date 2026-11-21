import { Sparkles } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { AiPage } from "./page";
import { aiStore } from "./lib/store";

export const aiModule: LifeModule = {
  id: "ai",
  title: "AI",
  description: "Savings recommendations and finance overviews.",
  href: "/ai",
  icon: Sparkles,
  accent: "violet",
  blobPrefix: "ai/",
  Page: AiPage,
  hydrate: () => aiStore.hydrate(),
};
