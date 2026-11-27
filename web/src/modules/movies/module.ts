import { Clapperboard } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { MoviesPage } from "./page";
import { MoviesWidget } from "./widget";
import { movieStore } from "./lib/store";

export const moviesModule: LifeModule = {
  id: "movies", title: "Үзэх жагсаалт", shortTitle: "Кино", description: "Үзэх кино, цувралын жагсаалт, үзэлтийн явц.",
  href: "/movies", icon: Clapperboard, accent: "violet", blobPrefix: "movies/",
  Page: MoviesPage, Widget: MoviesWidget, hydrate: () => movieStore.hydrate(),
};
