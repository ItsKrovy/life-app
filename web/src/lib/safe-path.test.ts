import assert from "node:assert/strict";
import test from "node:test";
import { safeInternalPath } from "./safe-path";

test("sign-in preserves app paths and rejects external or recursive returns", () => {
  for (const path of ["/", "/notes", "/spend/transactions?filter=last%207#list"]) {
    assert.equal(safeInternalPath(path), path);
  }
  for (const path of [
    undefined, "", "https://outside.invalid/", "//outside.invalid", "/\\outside.invalid",
    "/\t/outside.invalid", "/notes/..//outside.invalid", "/login?from=/", "/notes/../login/",
    "/api/security-v2/portal", "/_serverFn/example",
  ]) {
    assert.equal(safeInternalPath(path), null, path);
  }
});
