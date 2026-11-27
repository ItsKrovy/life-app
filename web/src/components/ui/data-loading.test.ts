import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataBoundary, type DataSource } from "./data-loading";
import type { StorageInfo } from "@/lib/module-store";

function render(status: StorageInfo["status"], source: StorageInfo["source"] = null) {
  const storage: StorageInfo = { status, source, blob: null, lastSyncedAt: null, error: null };
  const store: DataSource = {
    subscribeStorage: () => () => {},
    getStorage: () => storage,
    getServerStorage: () => storage,
    refresh: async () => {},
  };
  return renderToStaticMarkup(createElement(DataBoundary, {
    source: store,
    label: "Loading bills…",
    children: createElement("p", null, "Total: 0"),
  }));
}

test("initial server and cloud reads hide default financial values", () => {
  for (const status of ["boot", "loading"] as const) {
    const html = render(status);
    assert.match(html, /Loading bills/);
    assert.match(html, /aria-busy="true"/);
    assert.doesNotMatch(html, /Total: 0/);
  }
});

test("confirmed empty data is displayed after loading", () => {
  assert.match(render("synced", "default"), /Total: 0/);
});

test("background refreshes and offline caches keep usable content visible", () => {
  for (const status of ["loading", "syncing", "local-only"] as const) {
    assert.match(render(status, "local"), /Total: 0/);
    assert.doesNotMatch(render(status, "local"), /aria-busy/);
  }
});

test("failed uncached reads show retry instead of a false empty state", () => {
  const html = render("local-only", "default");
  assert.match(html, /Дахин оролдох/);
  assert.doesNotMatch(html, /Total: 0/);
});
