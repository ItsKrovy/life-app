import { Clapperboard } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { MoviesPage } from "./page";
import { MoviesWidget } from "./widget";
import { movieStore } from "./lib/store";

export const moviesModule: LifeModule = {
  id: "movies", title: "Movie Tracking", shortTitle: "Movies", description: "Your watchlist, your order, your place in every story.",
  href: "/movies", icon: Clapperboard, accent: "violet", blobPrefix: "movies/",
  Page: MoviesPage, Widget: MoviesWidget, hydrate: () => movieStore.hydrate(),
};
