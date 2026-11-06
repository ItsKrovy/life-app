import { createFileRoute } from "@tanstack/react-router";
import { retryOverview } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/retry")({ server: { handlers: { POST: ({ request }) => retryOverview(request) } } });
