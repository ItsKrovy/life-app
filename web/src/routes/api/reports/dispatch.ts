import { createFileRoute } from "@tanstack/react-router";
import { dispatchReports } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/dispatch")({ server: { handlers: { GET: ({ request }) => dispatchReports(request) } } });
