import { Wallet } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { SpendPage } from "@/modules/spend/page";
import { SpendWidget } from "@/modules/spend/widget";
import { actionLogStore } from "@/modules/spend/lib/action-log-store";
import { salaryLogStore } from "@/modules/spend/lib/salary-log-store";
import { spendStore } from "@/modules/spend/lib/store";
import { steamWishlistStore } from "@/modules/spend/lib/steam-wishlist-store";
import { summaryStore } from "@/modules/spend/lib/summary-store";

export const spendModule: LifeModule = {
  id: "spend",
  title: "Зарлага",
  description: "Өдөр тутмын бэлэн мөнгө, амьд үлдэх, зээл, хадгаламж.",
  href: "/spend",
  icon: Wallet,
  accent: "emerald",
  blobPrefix: "spend/",
  Page: SpendPage,
  Widget: SpendWidget,
  hydrate: () =>
    Promise.all([
      spendStore.hydrate(),
      summaryStore.hydrate(),
      actionLogStore.hydrate(),
      salaryLogStore.hydrate(),
      steamWishlistStore.hydrate(),
    ]).then(() => undefined),
};
