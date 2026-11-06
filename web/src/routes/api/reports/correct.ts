import { createFileRoute } from "@tanstack/react-router";
import { correctOverview } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/correct")({ server: { handlers: { POST: ({ request }) => correctOverview(request) } } });
