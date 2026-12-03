import { Inbox } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { LifeInboxPage } from "./page";

export const lifeInboxModule: LifeModule = {
  id: "life-inbox",
  title: "Life Inbox",
  description: "Мэдэгдэл, шуурхай командын лавлах ба түүх",
  href: "/life-inbox",
  icon: Inbox,
  accent: "sky",
  blobPrefix: "life-inbox/",
  Page: LifeInboxPage,
};
