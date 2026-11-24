import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { SPEND_STEAM_WISHLIST_PATH } from "./paths";
import { changeSteamWishlist, handleSteamWishlistMobile, loadSteamWishlist } from "./steam-wishlist.server";
import type { SteamWish } from "./steam-wishlist";

test("native wishlist saves preserve concurrent prices and reject stale deletion", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-11-25T03:00:00Z"));
  const config = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture" };
  const previous = Object.entries(config).map(([key, value]) => {
    const old = process.env[key];
    process.env[key] = value;
    return [key, old] as const;
  });
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const at = "2026-11-25T03:00:00.000Z";
  const game: SteamWish = {
    id: "wishlist-fixture-game", name: "Original", appId: 123, manualSale: null,
    regularPriceUsdCents: 2000, steamSale: null, checkedAt: null,
  };
  const other = { ...game, id: "wishlist-fixture-other", name: "Other game", appId: null };
  const sale = { percent: 50, priceUsdCents: 1100, endsAt: "2026-11-30T16:00:00.000Z" };
  const updatedGame = { ...game, regularPriceUsdCents: 2200 };
  let head: Snapshot = {
    pathname: SPEND_STEAM_WISHLIST_PATH, updatedAt: at, revision: 1, generation: "fixture",
    operationId: "wishlist-fixture-start", deleted: false, hash: "fixture",
    payload: { data: { items: [game, other], updatedAt: at }, updatedAt: at },
  };
  const receipts = new Map<string, Receipt>();
  const attempts: Commit[] = [];
  t.mock.method(globalThis, "fetch", async (target: string, request?: RequestInit) => {
    const url = new URL(target);
    assert.equal(url.origin, config.COORDINATOR_URL);
    if (url.pathname === "/document") return Response.json({ snapshot: head });
    if (url.pathname === "/receipt") {
      assert.equal(url.searchParams.get("pathname"), SPEND_STEAM_WISHLIST_PATH);
      return Response.json({ receipt: receipts.get(url.searchParams.get("operationId")!) ?? null });
    }
    assert.equal(url.pathname, "/commit");
    const commit: Commit = JSON.parse(request!.body as string);
    attempts.push(commit);
    assert.equal(commit.pathname, SPEND_STEAM_WISHLIST_PATH);
    if (attempts.length === 1) {
      head = { ...head, revision: 2, payload: { data: { items: [updatedGame, other], updatedAt: at }, updatedAt: at } };
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    }
    if (receipts.has(commit.operationId)) {
      assert.deepEqual(commit, attempts[1]);
      throw new TypeError("Lost acknowledgement again");
    }
    assert.equal(matches(head, commit.expected), true);
    head = { ...head, revision: head.revision + 1, operationId: commit.operationId,
      updatedAt: commit.updatedAt, payload: commit.payload as Snapshot["payload"] };
    receipts.set(commit.operationId, { requestHash: "fixture", snapshot: head });
    if (attempts.length === 2) throw new TypeError("Lost acknowledgement");
    return Response.json({ snapshot: head });
  });

  const save = (body: object) => handleSteamWishlistMobile(new Request("https://life.test/api/kotlin?module=steam-wishlist", {
    method: "POST", body: JSON.stringify(body),
  }));
  const change = { id: game.id, operationId: crypto.randomUUID(), expected: { name: game.name, manualSale: null },
    game: { name: "Renamed", manualSale: sale } };

  assert.equal((await save({ ...change, game: { ...change.game, manualSale: { ...sale, percent: 0 } } })).status, 400);
  assert.equal(attempts.length, 0);
  assert.deepEqual(await (await save(change)).json(), { ok: true, id: game.id });
  assert.deepEqual(attempts.map(commit => [commit.operationId, commit.source]), [
    [change.operationId, "ui"], [change.operationId, "ui"], [change.operationId, "ui"],
  ]);
  assert.deepEqual((await loadSteamWishlist()).items, [{ ...updatedGame, ...change.game }, other]);

  // A later web edit and a delayed retry from Windows must leave the new sale intact.
  await changeSteamWishlist({ action: "discount", id: game.id, sale: null });
  assert.equal((await save(change)).status, 200);
  assert.equal((await loadSteamWishlist()).items[0]?.manualSale, null);
  assert.equal((await save({ ...change, operationId: crypto.randomUUID(), expected: change.game, game: null })).status, 409);

  const remove = { ...change, operationId: crypto.randomUUID(),
    expected: { name: change.game.name, manualSale: null }, game: null };
  assert.equal((await save(remove)).status, 200);
  assert.equal((await save(remove)).status, 200);
  assert.deepEqual((await loadSteamWishlist()).items, [other]);
  assert.equal(attempts.length, 5);
});
