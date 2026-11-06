import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createSessionToken } from "../src/lib/auth";

// Operator-only smoke check. Credentials and finance content never go to stdout.
const base = process.argv.find(v => v.startsWith("--base="))?.slice(7) || "https://glpzghoo.space";
if (!process.env.APP_PASSWORD || !base.startsWith("https://")) throw new Error("A configured password and HTTPS base URL are required");
const token = await createSessionToken(process.env.APP_PASSWORD);
const root = resolve(".finance-report-preview");
await mkdir(root, { recursive: true, mode: 0o700 });
const send = process.argv.includes("--send");
let payload: Record<string, unknown> | null = null;
if (send) {
  try { payload = JSON.parse(await readFile(resolve(root, "live-request.json"), "utf8")); } catch { payload = { requestId: crypto.randomUUID() }; }
  await writeFile(resolve(root, "live-request.json"), JSON.stringify(payload), { mode: 0o600 });
}
const path = send ? "/api/reports/request" : process.argv.includes("--preview-ai") ? "/api/reports/preview" : "/api/reports/status";
const response = await fetch(new URL(path, base), {
  method: path.endsWith("status") ? "GET" : "POST", redirect: "manual", signal: AbortSignal.timeout(180000),
  headers: { Cookie: `life_session=${token}`, Origin: new URL(base).origin, "Content-Type": "application/json" },
  ...(path.endsWith("status") ? {} : { body: JSON.stringify(payload ?? { withAi: true }) }),
});
const raw = await response.text();
if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
  const code = (() => { try { return JSON.parse(raw).code; } catch { return undefined; } })();
  console.log(JSON.stringify({ ok: false, status: response.status, code, protectedOrUnauthorized: [301, 302, 307, 308, 401, 403].includes(response.status) }));
  process.exitCode = 1;
} else {
  const body = JSON.parse(raw);
  if (body.html) {
    await writeFile(resolve(root, "ai-preview.html"), body.html, { mode: 0o600 });
    await writeFile(resolve(root, "ai-preview.txt"), body.text, { mode: 0o600 });
    await writeFile(resolve(root, "ai-facts.json"), JSON.stringify(body.facts), { mode: 0o600 });
    await writeFile(resolve(root, "ai-usage.json"), JSON.stringify(body.usage), { mode: 0o600 });
    console.log(JSON.stringify({ ok: true, previewSaved: true, bytes: body.html.length }));
  } else if (body.report) {
    await writeFile(resolve(root, "live-result.json"), JSON.stringify(body.report), { mode: 0o600 });
    console.log(JSON.stringify({ ok: true, id: body.report.id, generationStatus: body.report.generationStatus, deliveryStatus: body.report.deliveryStatus, lastError: body.report.lastError }));
  } else console.log(JSON.stringify(body));
}
