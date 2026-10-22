import { Timer, History, BookOpen, Settings } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { FastingPage } from "./page";
import { FastingWidget } from "./widget";
import { fastingStore } from "./lib/store";
export const fastingModule: LifeModule = {
  id: "fasting",
  title: "Fasting",
  description: "A little time, a little awareness. Your fasting companion.",
  href: "/fasting",
  icon: Timer,
  accent: "violet",
  blobPrefix: "fasting/",
  Page: FastingPage,
  Widget: FastingWidget,
  hydrate: () => fastingStore.hydrate(),
  nav: [
    { href: "/fasting", label: "Your fast", icon: Timer },
    { href: "/fasting/history", label: "History", icon: History },
    { href: "/fasting/learn", label: "Learn", icon: BookOpen },
    { href: "/fasting/settings", label: "Settings", icon: Settings },
  ],
};
