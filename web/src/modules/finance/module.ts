import { Wallet } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { SpendPage } from "@/modules/spend/page";
import { financeStore } from "./lib/store";
export const financeModule: LifeModule = {
  id: "finance", title: "Санхүү", description: "Зардлууд, хадгаламж, төлбөрүүд нэг хараар.",
  href: "/finance", icon: Wallet, accent: "emerald", blobPrefix: "finance/", Page: SpendPage,
  hydrate: () => financeStore.hydrate(),
};
