import { createFileRoute } from "@tanstack/react-router";
import { reconcileOverview } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/reconcile")({ server: { handlers: { POST: ({ request }) => reconcileOverview(request) } } });
