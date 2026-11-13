import { Gamepad2 } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { gamingStore } from "./lib/store";
import { GamingPage } from "./page";

export const gamingModule: LifeModule = {
  id: "gaming",
  title: "Gaming",
  description: "Plan commander investments, track gear, and record speedup inventories.",
  href: "/gaming",
  icon: Gamepad2,
  accent: "amber",
  blobPrefix: "gaming/",
  Page: GamingPage,
  hydrate: () => gamingStore.hydrate(),
};
