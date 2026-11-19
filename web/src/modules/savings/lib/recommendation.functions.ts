import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { reportConfig } from "@/lib/finance-reports/config";
import type { SavingsRecommendationInput } from "./cycle-plan";
import { validatePlanRequest } from "./goals";
import { recommendSavings } from "./recommendation";

export const requestSavingsRecommendation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(({ plan, finances }: SavingsRecommendationInput) => ({
    plan: validatePlanRequest(plan),
    finances,
  }))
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
            ? "Your AI service is not configured."
            : code.startsWith("ai_http_429")
              ? "Your AI service is busy or out of credits. Try again later."
              : "Could not get a valid recommendation. Please try again.",
      };
    }
  });
