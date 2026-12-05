import { get } from "node:https";
import { readFile } from "node:fs/promises";
import { rejectInheritedCredentials } from "./isolation.ts";

export const appOrigin = "https://localhost:8791";
export const issuerOrigin = "https://localhost:8790";

export async function verifiedPilot(name: string) {
  rejectInheritedCredentials(process.env);
  if (!/^[a-z0-9-]{1,30}$/u.test(name)) throw new Error("Invalid synthetic pilot name");
  const directory = new URL(`../.staging/isolated-https-pilots/${name}/`, import.meta.url);
  const [credentials, ca] = await Promise.all([
    readFile(new URL("test-login.json", directory), "utf8"),
    readFile(new URL("localhost.pem", directory), "utf8"),
  ]);
  const fixture = JSON.parse(credentials);
  if (!/^[a-f0-9]{64}$/u.test(fixture.nonce)) throw new Error("Invalid synthetic pilot identity");
  const response = await new Promise<string>((resolve, reject) => {
    const request = get(appOrigin + "/api", { ca, rejectUnauthorized: true, signal: AbortSignal.timeout(5000) }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        body += chunk;
        if (body.length > 4096) request.destroy(new Error("Invalid synthetic identity response"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try { resolve(response.statusCode === 200 ? JSON.parse(body).syntheticId : ""); }
        catch { reject(new Error("Invalid synthetic identity response")); }
      });
    });
    request.on("error", reject);
  });
  if (response !== fixture.nonce) throw new Error("Unexpected synthetic application identity");
  return { fixture, ca };
}
