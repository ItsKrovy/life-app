import { createFileRoute } from "@tanstack/react-router";
import { reportsStatus } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/status")({ server: { handlers: { GET: ({ request }) => reportsStatus(request) } } });
