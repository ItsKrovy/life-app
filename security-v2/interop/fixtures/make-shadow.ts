// Public interoperability vector. Contains no account data.
import { writeFile } from "node:fs/promises";
import { privateWorkspace, sealShadow, workspace } from "../../shadow.ts";
const privateMode = process.argv[2] === "private";
const vector = await sealShadow(new Uint8Array(32).fill(7), "11111111-2222-4333-8444-555555555555", {
  ...(privateMode ? privateWorkspace : workspace), keyEpoch: 1, revision: 2, operationId: "interop-shadow-0001", previous: "a".repeat(64),
}, new TextEncoder().encode(privateMode ? "Life · private" : "Life · туршилт"));
await writeFile(new URL(privateMode ? "shadow-private.json" : "shadow.json", import.meta.url), JSON.stringify(vector, null, 2) + "\n");
