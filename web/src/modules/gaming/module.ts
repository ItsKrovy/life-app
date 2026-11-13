import { Gamepad2 } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { gamingStore } from "./lib/store";
import { GamingPage } from "./page";

export const gamingModule: LifeModule = {
  id: "gaming",
  title: "Gaming",
  description: "Plan commander and gear investments in Rise of Kingdoms.",
  href: "/gaming",
  icon: Gamepad2,
  accent: "amber",
  blobPrefix: "gaming/",
  Page: GamingPage,
  hydrate: () => gamingStore.hydrate(),
};
