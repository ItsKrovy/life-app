import { GraduationCap } from "lucide-react";
import type { LifeModule } from "../types";
import { KoreanPage } from "./page";
import { KoreanWidget } from "./widget";
import { koreanStore } from "./lib/store";
import { koreanPracticeStore } from "./lib/practice-store";
export const koreanModule: LifeModule = { id: "korean", title: "Солонгос хэлний хичээл", shortTitle: "Солонгос хэл", description: "Солонгос хэлний өгүүлбэрийг дадлагажуулж, долоо хоногийн оноо бичээрэй.", href: "/korean", icon: GraduationCap, accent: "violet", blobPrefix: "korean/", Page: KoreanPage, Widget: KoreanWidget, hydrate: () => {
  koreanPracticeStore.get();
  return koreanStore.hydrate();
} };
