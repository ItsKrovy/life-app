import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const vercelDeployment = /^dpl_[A-Za-z0-9]+$/u;
const workerVersion = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

async function readIntent({ approval, artifacts }, destination, idPattern) {
  if (approval.destination !== destination) throw new Error("Incorrect provider approval destination");
  const { commit, version, previous } = JSON.parse(await readFile(join(artifacts, "deployment.json"), "utf8"));
  if (commit !== approval.commit || typeof version !== "string" || !idPattern.test(version) ||
      typeof previous !== "string" || !idPattern.test(previous) || previous === version) {
    throw new Error("Invalid signed deployment intent");
  }
  return { version, previous };
}

function providerApi(origin, token, fetcher) {
  return async (method, path, query = {}, body) => {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(query);
    const response = await fetcher(url, {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Provider ${method} failed with HTTP ${response.status}`);
    return method === "GET" ? response.json() : response.body?.cancel();
  };
}

async function waitForDeployment(observe, version, pause) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (await observe(version)) return;
    if (attempt < 11) await pause(2_500);
  }
  throw new Error("Provider has not confirmed the approved deployment");
}

// The isolated publisher configures the project, domains and credentials.
// deployment.json is signed input from the independently staged build.
export function vercelPromotion({ destination, teamId, projectId, domains, token, fetcher = fetch, pause = delay }) {
  if (!token || !/^prj_[A-Za-z0-9]+$/u.test(projectId) || !/^team_[A-Za-z0-9]+$/u.test(teamId) ||
      !Array.isArray(domains) || !domains.length || new Set(domains).size !== domains.length ||
      domains.some(domain => !/^[a-z0-9.-]+$/u.test(domain))) {
    throw new Error("Invalid Vercel publisher policy");
  }
  const request = providerApi("https://api.vercel.com", token, fetcher);
  const scope = { teamId };
  const observe = async id => {
    const aliases = await Promise.all(domains.map(domain =>
      request("GET", `/v4/aliases/${domain}`, { ...scope, projectId })));
    return aliases.every((value, index) =>
      value.alias === domains[index] && value.projectId === projectId && value.deploymentId === id);
  };
  return async input => {
    const { version, previous } = await readIntent(input, destination, vercelDeployment);
    const deployment = await request("GET", `/v13/deployments/${version}`, scope);
    if (deployment.id !== version || deployment.projectId !== projectId ||
        deployment.target !== "production" || deployment.readyState !== "READY" ||
        deployment.meta?.lifeReleaseCommit !== input.approval.commit) {
      throw new Error("Vercel deployment identity or readiness does not match approval");
    }
    const inventory = await request("GET", `/v9/projects/${projectId}/domains`, { ...scope, production: "true", limit: 100 });
    if (inventory.pagination?.next !== null || inventory.domains?.length !== domains.length ||
        new Set(inventory.domains.map(item => item.name)).size !== domains.length ||
        inventory.domains.some(item => item.projectId !== projectId || !item.verified || !domains.includes(item.name))) {
      throw new Error("Vercel production domain inventory differs from publisher policy");
    }
    if (!await observe(previous)) throw new Error("Vercel domains moved since approval");
    await request("POST", `/v10/projects/${projectId}/promote/${version}`, scope, {});
    await waitForDeployment(observe, version, pause);
  };
}

export function workerDeployment({ destination, accountId, script, token, fetcher = fetch, pause = delay }) {
  if (!token || !/^[a-f0-9]{32}$/u.test(accountId) || !/^[a-z0-9][a-z0-9-]*$/u.test(script)) {
    throw new Error("Invalid Cloudflare publisher policy");
  }
  const request = providerApi("https://api.cloudflare.com", token, fetcher);
  const worker = `/client/v4/accounts/${accountId}/workers/scripts/${script}`;
  const path = `${worker}/deployments`;
  const observe = async id => {
    const data = await request("GET", path);
    const versions = data.result?.deployments?.[0]?.versions;
    return data.success === true && versions?.length === 1 &&
      versions[0].version_id === id && versions[0].percentage === 100;
  };
  return async input => {
    const { version, previous } = await readIntent(input, destination, workerVersion);
    const staged = await request("GET", `${worker}/versions/${version}`);
    if (staged.success !== true || staged.result?.id !== version ||
        staged.result.annotations?.["workers/tag"] !== input.approval.commit) {
      throw new Error("Cloudflare Worker version does not match approval");
    }
    if (!await observe(previous)) throw new Error("Cloudflare Worker moved since approval");
    await request("POST", path, {}, { strategy: "percentage", versions: [{ version_id: version, percentage: 100 }] });
    await waitForDeployment(observe, version, pause);
  };
}
