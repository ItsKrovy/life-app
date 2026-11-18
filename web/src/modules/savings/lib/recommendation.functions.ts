import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { reportConfig } from "@/lib/finance-reports/config";
import { validatePlanRequest } from "./goals";
import { recommendSavings } from "./recommendation";

export const requestSavingsRecommendation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(validatePlanRequest)
  .handler(async ({ data }) => {
    try {
      const config = reportConfig();
      const recommendation = await recommendSavings(
        data,
        config.model,
        config.language,
      );
      return { ok: true as const, recommendation };
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return {
        ok: false as const,
        error:
          code === "ai_not_configured"
            ? "Your AI service is not configured. You can still enter a plan manually."
            : code.startsWith("ai_http_429")
              ? "Your AI service is busy or out of credits. Try again later, or enter a plan manually."
              : "Could not get a valid recommendation. Your savings are unchanged; retry or enter a plan manually.",
      };
    }
  });
