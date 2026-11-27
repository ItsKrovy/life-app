import { Gamepad2 } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { gamingStore } from "./lib/store";
import { GamingPage } from "./page";

export const gamingModule: LifeModule = {
  id: "gaming",
  title: "Тоглоом",
  description: "Командын хөрөнгө оруулалт, замын тоног төхөөрөмжийг төлөвлөж, нөөцийг хурдасгах бүртгэл хийх.",
  href: "/gaming",
  icon: Gamepad2,
  accent: "amber",
  blobPrefix: "gaming/",
  Page: GamingPage,
  hydrate: () => gamingStore.hydrate(),
};
