import { Zap } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { ElectricityPage } from "./page";
import { electricityStore } from "./lib/store";

export const electricityModule: LifeModule = {
  id: "electricity",
  title: "Цахилгааны хэрэглээ",
  shortTitle: "Цахилгаан",
  description: "Тоолуурын заалт, өдрийн дундаж, сарын хэрэглээ",
  href: "/electricity",
  icon: Zap,
  accent: "amber",
  blobPrefix: "electricity/",
  Page: ElectricityPage,
  hydrate: () => electricityStore.hydrate(),
};
