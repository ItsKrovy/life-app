import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FxWarning } from "./fx-warning";
import { readFileSync } from "node:fs";
test("warning renders correct relative age and disappears on success", () => {
  const status = {
    lastSuccessfulRefreshAt: "2026-09-19T00:00:00Z",
    isStale: true,
    staleDays: 2,
  };
  assert.match(
    renderToStaticMarkup(createElement(FxWarning, { status })),
    /Last Updated: 2 days ago/,
  );
  assert.match(
    renderToStaticMarkup(createElement(FxWarning, { status })),
    /Update now/,
  );
  assert.equal(
    renderToStaticMarkup(
      createElement(FxWarning, {
        status: { ...status, isStale: false, staleDays: 0 },
      }),
    ),
    "",
  );
});
test("subscriptions view places a single warning before the overview, outside bill rows", () => {
  const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.equal(source.match(/<FxWarning /g)?.length, 1);
  assert.ok(
    source.indexOf("<FxWarning ") <
      source.indexOf('aria-label="Bill overview"'),
  );
  assert.ok(source.indexOf("<FxWarning ") < source.indexOf("bills.map((bill)"));
});
