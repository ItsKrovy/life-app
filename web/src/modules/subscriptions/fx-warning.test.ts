import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FxWarning } from "./fx-warning";
import { readFileSync } from "node:fs";
test("banner renders relative age and remains visible on success", () => {
  const status = {
    lastSuccessfulRefreshAt: "2026-09-19T00:00:00Z",
    isStale: true,
    staleDays: 2,
  };
  assert.match(
    renderToStaticMarkup(createElement(FxWarning, { status })),
    /Хамгийн сүүлд шинэчилсэн: 2 хоногийн өмнө/,
  );
  assert.match(
    renderToStaticMarkup(createElement(FxWarning, { status })),
    /Одоо шинэчлэх/,
  );
  assert.match(
    renderToStaticMarkup(
      createElement(FxWarning, {
        status: {
          ...status,
          lastSuccessfulRefreshAt: new Date().toISOString(),
          isStale: false,
          staleDays: 0,
        },
      }),
    ),
    /Хамгийн сүүлд шинэчилсэн: минут хүрэхгүй хугацааны өмнө/,
  );
});
test("subscriptions view places a single warning inside the bills tab", () => {
  const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.equal(source.match(/<FxWarning /g)?.length, 1);
  assert.ok(
    source.indexOf('<TabsContent value="bills"') <
      source.indexOf("<FxWarning "),
  );
  assert.ok(source.indexOf("<FxWarning ") < source.indexOf("bills.map((bill)"));
});

test("dashboard bill cards and the home widget do not show the FX banner", () => {
  const spendCard = readFileSync(
    new URL("./spend-card.tsx", import.meta.url),
    "utf8",
  );
  const widget = readFileSync(new URL("./widget.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(spendCard, /FxWarning/);
  assert.doesNotMatch(widget, /FxWarning/);
});
test("banner shows today's exchange-rate movement", () => {
  const markup = renderToStaticMarkup(
    createElement(FxWarning, {
      status: {
        lastSuccessfulRefreshAt: new Date().toISOString(),
        isStale: false,
        staleDays: 0,
        dailyChanges: [{ currency: "USD", direction: "up", amount: 15.7 }],
      },
    }),
  );
  assert.match(markup, /USD-ийн ханш өчигдрөөс 15.7 ₮-өөр өссөн/);
});
