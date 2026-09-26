import { createFileRoute } from "@tanstack/react-router";
import { handleReplicaRequest } from "@/lib/storage-replica";

export const Route = createFileRoute("/api/storage")({
  server: { handlers: {
    POST: ({ request }) => handleReplicaRequest(request),
    PUT: ({ request }) => handleReplicaRequest(request),
  } },
});
