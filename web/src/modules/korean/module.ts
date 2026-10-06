import { GraduationCap } from "lucide-react";
import type { LifeModule } from "../types";
import { KoreanPage } from "./page";
import { KoreanWidget } from "./widget";
import { koreanStore } from "./lib/store";
export const koreanModule: LifeModule = { id: "korean", title: "Korean grades", shortTitle: "Korean", description: "Record your Korean score each week.", href: "/korean", icon: GraduationCap, accent: "violet", blobPrefix: "korean/", Page: KoreanPage, Widget: KoreanWidget, hydrate: () => koreanStore.hydrate() };
