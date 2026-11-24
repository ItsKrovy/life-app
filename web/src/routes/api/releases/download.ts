import { createFileRoute } from "@tanstack/react-router";
import { downloadDesktopRelease } from "@/lib/desktop-releases/http";

export const Route = createFileRoute("/api/releases/download")({
  server: { handlers: { GET: () => downloadDesktopRelease() } },
});
