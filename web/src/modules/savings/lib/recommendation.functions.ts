import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { reportConfig } from "@/lib/finance-reports/config";
import type { SavingsRecommendationInput } from "./cycle-plan";
import { validatePlanRequest } from "./goals";
import { recommendSavings, savingsRecommendationError } from "./recommendation";

export const requestSavingsRecommendation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(({ plan, retirementProjection, finances }: SavingsRecommendationInput) => ({
    plan: validatePlanRequest(plan),
    retirementProjection,
    finances,
  }))
  .handler(async ({ data }) => {
    try {
      const { language } = reportConfig();
      const recommendation = await recommendSavings(data, language);
      return { ok: true as const, recommendation };
    } catch (error) {
      return { ok: false as const, error: savingsRecommendationError(error) };
    }
  });
