import { spawn } from "node:child_process";
import { connect, createServer, type Server } from "node:net";
import { assertSyntheticSandbox } from "./isolation.ts";

assertSyntheticSandbox(process.env);
const [, , mode, ...args] = process.argv;
if (mode !== "smoke" && mode !== "sms" && mode !== "shadow") throw new Error("Unknown pilot client mode");
const gateways: Server[] = [];
try {
  for (const [name, port] of [["issuer", 8790], ["web", 8791]] as const) {
    const server = createServer(client => {
      const backend = connect("/pilot-bridge/" + name + ".sock");
      client.on("error", () => backend.destroy());
      backend.on("error", () => client.destroy());
      client.on("close", () => backend.destroy());
      backend.on("close", () => client.destroy());
      client.pipe(backend).pipe(client);
    });
    gateways.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
  }
  const program = mode === "sms" ? "development/fixtures.ts" : mode === "shadow" ? "development/shadow-smoke.ts" : "development/smoke.ts";
  const client = spawn(process.execPath, [program, ...args], { stdio: ["ignore", "inherit", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    client.once("error", reject);
    client.once("exit", code => {
      process.exitCode = code ?? 1;
      resolve();
    });
  });
} finally {
  for (const server of gateways) server.close();
}
