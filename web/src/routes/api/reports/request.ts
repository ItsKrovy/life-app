import { createFileRoute } from "@tanstack/react-router";
import { requestOverview } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/request")({ server: { handlers: { POST: ({ request }) => requestOverview(request) } } });
