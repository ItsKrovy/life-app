import { createFileRoute } from "@tanstack/react-router";
import { authorizeRealtime } from "@/lib/realtime-auth.server";

export const Route = createFileRoute("/api/realtime/authorize")({
  server: { handlers: { POST: ({ request }) => authorizeRealtime(request) } },
});
