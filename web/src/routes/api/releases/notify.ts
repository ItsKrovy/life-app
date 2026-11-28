import { createFileRoute } from "@tanstack/react-router";
import { notifyRelease } from "@/lib/desktop-releases/http";

export const Route = createFileRoute("/api/releases/notify")({
  server: { handlers: { POST: ({ request }) => notifyRelease(request) } },
});
