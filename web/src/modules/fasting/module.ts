import { Timer, History, BookOpen, Settings } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { FastingPage } from "./page";
import { FastingWidget } from "./widget";
import { fastingStore } from "./lib/store";
export const fastingModule: LifeModule = {
  id: "fasting",
  title: "Мацаг",
  description: "Багахан цаг хугацаа, багахан ухамсар. Танд оройтон хамтрагч.",
  href: "/fasting",
  icon: Timer,
  accent: "violet",
  blobPrefix: "fasting/",
  Page: FastingPage,
  Widget: FastingWidget,
  hydrate: () => fastingStore.hydrate(),
  nav: [
    { href: "/fasting", label: "Таны хурдан", icon: Timer },
    { href: "/fasting/history", label: "Түүх", icon: History },
    { href: "/fasting/learn", label: "Суралцах", icon: BookOpen },
    { href: "/fasting/settings", label: "Тохиргоо", icon: Settings },
  ],
};
