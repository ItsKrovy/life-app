import { createFileRoute } from "@tanstack/react-router";
import { previewReport } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/preview")({ server: { handlers: { POST: ({ request }) => previewReport(request) } } });
