import { Activity } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { StatusPage } from "./page";
import { statusStore } from "./lib/store";
export const statusModule: LifeModule = {
  id: "status", title: "Status", description: "Schedules and everyday status.", href: "/status",
  icon: Activity, accent: "amber", blobPrefix: "status/", Page: StatusPage, hydrate: () => statusStore.hydrate(),
};
