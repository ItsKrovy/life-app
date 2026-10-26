import { Activity } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { StatusPage } from "./page";
import { statusStore } from "./lib/store";
export const statusModule: LifeModule = {
  id: "status", title: "Status", description: "Finance, heater, weather, and fasting at a glance.", href: "/status",
  icon: Activity, accent: "amber", blobPrefix: "status/", Page: StatusPage, hydrate: () => statusStore.hydrate(),
};
