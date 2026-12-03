import { appendFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { createR2Client, releaseStore } from "./r2.mjs";
import { manageStorage, storageSummary, warningBytes } from "./storage.mjs";

async function summary(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, message);
}

function warning(message) {
  console.log(`::warning::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
}

export async function runStorage(client, options) {
  const store = releaseStore(client, process.env.DESKTOP_RELEASE_PUBLIC_KEY?.trim());
  let report;
  try {
    report = await manageStorage(store, options);
  } catch (error) {
    await summary(`## R2 release storage\n\nStorage check failed. ${error.message.replace(/[\r\n]+/g, " ")}\n`);
    throw error;
  }
  if (Math.max(report.before.Bucket.bytes, report.projected ?? 0) > warningBytes) {
    warning("R2 bucket storage or projected publication exceeds 7 GB. Review the storage summary.");
  }
  for (const issue of report.issues) warning(issue);
  if (report.dryRun) for (const { Key } of report.eligible) console.log(`Dry-run candidate: ${Key}`);
  await summary(storageSummary(report));
  if (report.failure) throw new Error(report.failure);
}

if (import.meta.main) {
  const args = process.argv.slice(2).join(" ");
  if (args === "preflight") {
    const uploads = JSON.parse(await text(process.stdin));
    await runStorage(createR2Client(), { uploads });
  } else if (args === "maintain --dry-run" || args === "maintain --apply") {
    await runStorage(createR2Client(), { dryRun: args.endsWith("--dry-run") });
  } else {
    throw new Error("Expected maintain --dry-run, maintain --apply, or preflight.");
  }
}
