import { Activity } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { StatusPage } from "./page";
import { statusStore } from "./lib/store";
export const statusModule: LifeModule = {
  id: "status", title: "Үйлчилгээ", description: "Халаагуур, цаг агаар, мацаг, Солонгос хэл, үзэх жагсаалт, тэмдэглэл.", href: "/status",
  icon: Activity, accent: "amber", blobPrefix: "status/", Page: StatusPage, hydrate: () => statusStore.hydrate(),
};
