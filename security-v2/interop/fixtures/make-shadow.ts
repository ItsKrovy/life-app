// Public interoperability vector. Contains no account data.
import { writeFile } from "node:fs/promises";
import { sealShadow, workspace } from "../../shadow.ts";
const vector = await sealShadow(new Uint8Array(32).fill(7), "11111111-2222-4333-8444-555555555555", {
  ...workspace, keyEpoch: 1, revision: 2, operationId: "interop-shadow-0001", previous: "a".repeat(64),
}, new TextEncoder().encode("Life · туршилт"));
await writeFile(new URL("shadow.json", import.meta.url), JSON.stringify(vector, null, 2) + "\n");
