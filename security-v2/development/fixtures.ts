import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql, JSONValue } from "postgres";
import { createDefaultAppData } from "../../web/src/modules/spend/types.ts";

const appOrigin = "https://localhost:8791";
const tz = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit" });
const day = (date: Date) => tz.format(date);

export async function seedSyntheticDocuments(sql: Sql, marker: string) {
  await sql.begin(async tx => {
    await tx`create table if not exists life_synthetic_fixture (marker text primary key)`;
    await tx`insert into life_synthetic_fixture(marker) values (${marker}) on conflict do nothing`;
    await tx`create table if not exists documents (
      pathname text primary key, payload jsonb not null, updated_at timestamptz not null default now()
    )`;
    const current = new Date();
    const now = current.toISOString(), today = day(current), tomorrow = day(new Date(current.getTime() + 86_400_000));
    const spend = createDefaultAppData();
    spend.budget.dailyLimit = 48_000;
    spend.settings.smsSender = "999001";
    spend.revenue = { ...spend.revenue, entries: [{ id: "fixture-pay-cycle", amount: 1_350_000, receivedOn: today, createdAt: now }],
      setupMode: "balance", spendFrom: today, endDate: day(new Date(current.getTime() + 24 * 86_400_000)), saveThisMonth: true };
    spend.expenses = [{ id: "fixture-expense", amount: 12_500, date: today, createdAt: now,
      category: "other", note: "Fictional grocery expense" }];
    const savings = {
      balance: 765_432.10, birthday: "1995-05-17", annualRate: 13.8, monthlyContribution: 92_000,
      accountNumber: "0000000000", contributionStartDate: null, contributionEndDate: null, termStartDate: null,
      openingChannel: "online", depositHistory: [], totalInterestEarned: 0,
    };
    const bill = (id: string, name: string, amount: number, category: string) => ({
      id, name, amount, category, currency: "MNT", frequency: "monthly", nextDue: tomorrow,
      anchorDay: Number(tomorrow.slice(-2)), paused: false, autopay: false, notes: "Fictional pilot bill",
    });
    const bills = { version: 1, updatedAt: now, payments: [], bills: [
      bill("fixture-utility", "Fictional utilities", 67_000, "Utilities"),
      bill("fixture-subscription", "Fictional streaming", 23_990, "Entertainment"),
    ] };
    for (const [path, payload] of [
      ["spend/data.json", { updatedAt: now, data: spend }],
      ["state/planner.json", { updatedAt: now, settings: savings }],
      ["subscriptions/data.json", { updatedAt: now, data: bills }],
    ] as const) {
      const serialized = JSON.parse(JSON.stringify(payload)) as JSONValue;
      await tx`insert into documents(pathname,payload) values (${path}, ${tx.json(serialized)}) on conflict do nothing`;
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scenario = process.argv[2] ?? "expense";
  const name = process.argv[3] ?? "default";
  if (!/^[a-z0-9-]{1,30}$/u.test(name) || !["expense", "income", "late", "duplicate"].includes(scenario)) {
    throw new Error("Choose expense, income, late or duplicate and a synthetic pilot name");
  }
  const directory = fileURLToPath(new URL(`../.staging/https-pilots/${name}/`, import.meta.url));
  const state = JSON.parse(await readFile(join(directory, "test-login.json"), "utf8"));
  const cert = await readFile(join(directory, "localhost.pem"), "utf8");
  const tls = await import("node:https");
  const instant = new Date(Date.now() - (scenario === "late" ? 2 * 86_400_000 : 0));
  const postedOn = day(instant);
  const credit = scenario === "income";
  const message = `000*****00 has been ${credit ? "credited" : "debited"} with ${credit ? "51,230.75" : "7,890.25"}. Date: ${postedOn}. Remarks: ${credit ? "FICTIONAL BONUS" : "FICTIONAL CAFE"} Balance: 987,654.32,`;
  const raw = JSON.stringify({ number: "999001", sender: "999001", timestamp: instant.toISOString(), message });
  const post = () => new Promise<number>((resolve, reject) => {
    const request = tls.request(appOrigin + "/api", { method: "POST", ca: cert,
      headers: { "Content-Type": "application/json", "x-sms-secret": state.legacySms } }, response => {
      response.resume();
      response.once("end", () => resolve(response.statusCode ?? 0));
    });
    request.setTimeout(10_000, () => request.destroy());
    request.once("error", reject);
    request.end(raw);
  });
  const status = await post();
  if (status !== 200 || (scenario === "duplicate" && await post() !== 200)) throw new Error("Synthetic SMS submission failed");
  console.log("Fictional SMS scenario completed");
}
