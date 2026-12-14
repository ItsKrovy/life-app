import { Landmark } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { LoansPage } from "./page";

export const loansModule: LifeModule = {
  id: "loans",
  title: "Зээл",
  description: "Зээлийн үлдэгдэл, төлөх хугацаа, төлөлтийн түүх.",
  href: "/loans",
  icon: Landmark,
  accent: "amber",
  blobPrefix: "spend/",
  Page: LoansPage,
};
