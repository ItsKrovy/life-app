import { DOCUMENT_PATHS, type D1ReplicaStatus } from "../src/protocol";

async function main() {
  const args = process.argv.slice(2);
  const backfill = args[0] === "--backfill";
  if (args.length > 1 || (args.length === 1 && !backfill && args[0] !== "--verify")) {
    throw new Error("Usage: npm run backfill:d1 -- [--backfill | --verify]");
  }
  const { COORDINATOR_URL, COORDINATOR_SECRET } = process.env;
  if (!COORDINATOR_URL || !COORDINATOR_SECRET) {
    throw new Error("Set COORDINATOR_URL and COORDINATOR_SECRET before running the D1 backfill.");
  }
  const endpoint = new URL("/replicas/d1", COORDINATOR_URL);
  if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(endpoint.hostname)) {
    throw new Error("Coordinator requires HTTPS.");
  }
  const results = await Promise.allSettled(Array.from(DOCUMENT_PATHS, async pathname => {
    const url = new URL(endpoint);
    url.searchParams.set("pathname", pathname);
    const response = await fetch(url, {
      method: backfill ? "POST" : "GET", redirect: "error", cache: "no-store",
      headers: { authorization: `Bearer ${COORDINATOR_SECRET}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`${pathname}: coordinator HTTP ${response.status}`);
    const result = await response.json() as D1ReplicaStatus;
    if (!["pending", "uninitialized", "verified"].includes(result.state)) {
      throw new Error(`${pathname}: unexpected response from the coordinator`);
    }
    return { pathname, ...result };
  }));
  for (const result of results) {
    if (result.status === "fulfilled") console.log(JSON.stringify(result.value));
    else console.error(result.reason instanceof Error ? result.reason.message : "D1 backfill request failed");
  }
  if (results.some(result => result.status === "rejected" || (!backfill && result.value.state === "pending"))) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "D1 backfill failed");
  process.exitCode = 1;
});
