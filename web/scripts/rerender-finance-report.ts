import { writeFile } from "node:fs/promises";
import { getSql, ensureSchema } from "../src/lib/db/client";
import { reportConfig } from "../src/lib/finance-reports/config";
import { ReportRepository } from "../src/lib/finance-reports/repository";
import { renderReport } from "../src/lib/finance-reports/render";

// Prepares one explicit design revision. The authenticated retry endpoint owns
// delivery; the saved facts and AI commentary are reused without another AI call.
const [reportId, requestId] = process.argv.slice(2);
if (![reportId, requestId].every(v => v && /^[a-zA-Z0-9_-]{16,100}$/.test(v))) throw new Error("Provide report ID and a stable revision request ID");
const sql = getSql();
try {
  const repo = new ReportRepository(sql, ensureSchema);
  const original = await repo.get(reportId!);
  if (!original?.facts || !original.overview) throw new Error("The original report needs saved facts and AI commentary");
  const revision = await repo.corrected(reportConfig(), original.id, requestId!, new Date());
  if (!revision) throw new Error("Report not found");
  const claimed = await repo.claim(revision.id, new Date());
  if (claimed) {
    claimed.period = original.period;
    claimed.facts = original.facts;
    claimed.factsHash = original.factsHash;
    claimed.overview = original.overview;
    claimed.model = original.model;
    claimed.promptVersion = original.promptVersion;
    claimed.language = original.language;
    claimed.contentSourceReportId = original.id;
    claimed.usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0, conservative_cost_micros: 0 };
    claimed.rendered = renderReport(original.facts, original.overview);
    claimed.rendered.subject = `Updated design · ${claimed.rendered.subject}`;
    claimed.generationStatus = "ready";
    claimed.leaseUntil = null;
    await repo.save(claimed);
  }
  await writeFile(".finance-report-preview/design-revision.json", JSON.stringify({ reportId: revision.id }), { mode: 0o600 });
  console.log(JSON.stringify({ reportId: revision.id, revision: revision.revision, prepared: Boolean(claimed) }));
} finally { await sql.end(); }
