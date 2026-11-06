import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { reportConfig } from "../src/lib/finance-reports/config";
import { readReportSources } from "../src/lib/finance-reports/sources";
import { calculateReport } from "../src/lib/finance-reports/calculate";
import { reportPeriod } from "../src/lib/finance-reports/periods";
import { renderReport } from "../src/lib/finance-reports/render";
import { generateBudgetedOverview } from "../src/lib/finance-reports/budget";
import { getSql } from "../src/lib/db/client";

const config = reportConfig();
const now = new Date(process.env.FINANCE_REPORT_PREVIEW_AT || Date.now());
const period = reportPeriod(process.argv.includes("--manual") ? "manual" : "scheduled", now, config.timezone);
const output = resolve(".finance-report-preview");
try {
  const facts = calculateReport(await readReportSources(), period, now);
  const ai = process.argv.includes("--ai") ? await generateBudgetedOverview(facts, config.model, config.language) : null;
  const report = renderReport(facts, ai?.overview ?? null);
  await mkdir(output, { recursive: true, mode: 0o700 });
  for (const [name, contents] of [["report.html", report.html], ["report.txt", report.text], ["facts.json", JSON.stringify(facts, null, 2)], ["usage.json", JSON.stringify(ai?.usage ?? {}, null, 2)]]) {
    await writeFile(resolve(output, name!), contents!, { mode: 0o600 });
  }
  console.log(`Preview saved privately to ${output}. No email sent. AI ${ai ? "generated" : "not requested"}.`);
} catch {
  console.error("Preview failed. Check authenticated storage and optional AI configuration; no email was sent.");
  process.exitCode = 1;
} finally { await getSql().end(); }
