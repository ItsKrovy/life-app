import { CalendarClock } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { SubscriptionsPage } from "./page";
import { SubscriptionsWidget } from "./widget";
import { subscriptionsStore } from "./lib/store";
export const subscriptionsModule: LifeModule = {
  id: "subscriptions",
  title: "Bills & subscriptions",
  shortTitle: "Bills",
  description: "Your recurring costs, under control.",
  href: "/subscriptions",
  icon: CalendarClock,
  accent: "violet",
  blobPrefix: "subscriptions/",
  Page: SubscriptionsPage,
  Widget: SubscriptionsWidget,
  hydrate: () => subscriptionsStore.hydrate(),
};
