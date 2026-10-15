import { NotebookPen } from "lucide-react";
import type { LifeModule } from "@/modules/types";
import { NotesPage } from "./page";
import { NotesWidget } from "./widget";
import { notesStore } from "./lib/store";

export const notesModule: LifeModule = {
  id: "notes",
  title: "Notes",
  description: "A little space for plans, lists, and things to remember.",
  href: "/notes",
  icon: NotebookPen,
  accent: "amber",
  blobPrefix: "notes/",
  Page: NotesPage,
  Widget: NotesWidget,
  hydrate: () => notesStore.hydrate(),
};
