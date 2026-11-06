import { createFileRoute } from "@tanstack/react-router";
import { deliveryWebhook } from "@/lib/finance-reports/http";
export const Route = createFileRoute("/api/reports/webhook")({ server: { handlers: { POST: ({ request }) => deliveryWebhook(request) } } });
