import { CalendarClock } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { SubscriptionsPage } from "./page";
import { SubscriptionsWidget } from "./widget";
import { subscriptionsStore } from "./lib/store";
export const subscriptionsModule: LifeModule = {
  id: "subscriptions",
  title: "Төлбөр, захиалга",
  shortTitle: "Төлбөрүүд",
  description: "Таны давтагдашгүй зардал хяналтад байна.",
  href: "/subscriptions",
  icon: CalendarClock,
  accent: "violet",
  blobPrefix: "subscriptions/",
  Page: SubscriptionsPage,
  Widget: SubscriptionsWidget,
  hydrate: () => subscriptionsStore.hydrate(),
};
