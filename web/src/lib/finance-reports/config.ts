export type ReportConfig = {
  enabled: boolean; scheduledEnabled: boolean; recipient: string; sender: string; timezone: string;
  language: string; model: string; retentionDays: number;
};
export function reportConfig(env = process.env): ReportConfig {
  const timezone = env.FINANCE_REPORT_TIMEZONE?.trim() || "Asia/Ulaanbaatar";
  Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  const policy = env.FINANCE_REPORT_COMPARE_POLICY || "ordinal-weekday";
  if (!["ordinal-weekday", "ordinal-monday"].includes(policy)) throw new Error("unsupported_report_comparison_policy");
  return {
    enabled: env.FINANCE_REPORTS_ENABLED === "true" && (!env.VERCEL_ENV || env.VERCEL_ENV === "production"),
    scheduledEnabled: env.FINANCE_REPORTS_SCHEDULED_ENABLED !== "false",
    recipient: env.FINANCE_REPORT_TO?.trim() || "my.as.glpzghoo@gmail.com",
    sender: env.FINANCE_REPORT_FROM?.trim() || "finance@glpzghoo.space",
    timezone, language: env.FINANCE_REPORT_LANGUAGE?.trim() || "English",
    model: env.FINANCE_REPORT_MODEL?.trim() || "gpt-6-astra",
    retentionDays: Math.min(365, Math.max(7, Number(env.FINANCE_REPORT_RETENTION_DAYS) || 90)),
  };
}
export function reportSetup(config: ReportConfig, env = process.env): string[] {
  return [
    ...(!env.DATABASE_URL ? ["DATABASE_URL"] : []),
    ...(!env.APP_PASSWORD ? ["APP_PASSWORD"] : []),
    ...(!config.model ? ["FINANCE_REPORT_MODEL"] : []),
    ...(!env.OPENAI_API_KEY ? ["OPENAI_API_KEY"] : []),
    ...(!env.RESEND_API_KEY ? ["RESEND_API_KEY"] : []),
    ...(!env.RESEND_WEBHOOK_SECRET ? ["RESEND_WEBHOOK_SECRET"] : []),
    ...(!env.CRON_SECRET ? ["CRON_SECRET"] : []),
    ...(!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.recipient) ? ["FINANCE_REPORT_TO"] : []),
    ...(!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.sender) ? ["FINANCE_REPORT_FROM"] : []),
  ];
}
