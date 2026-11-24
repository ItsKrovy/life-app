import { createFileRoute } from "@tanstack/react-router";
import { notifyDesktopRelease } from "@/lib/desktop-releases/http";

export const Route = createFileRoute("/api/releases/notify")({
  server: { handlers: { POST: ({ request }) => notifyDesktopRelease(request) } },
});
