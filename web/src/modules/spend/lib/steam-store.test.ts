import assert from "node:assert/strict";
import test from "node:test";
import { parseSteamStoreGame } from "./steam-store.server";
import { manualSteamDeadline, needsSteamPriceCheck, normalizeSteamWishlist, parseSteamAppId, steamSaleDaysLeft } from "./steam-wishlist";

const now = new Date("2026-11-24T01:00:00Z");
const end = new Date("2026-11-30T18:00:00Z");
const purchase = {
  packageid: 402134, purchase_option_name: "Red Dead Redemption 2",
  original_price_in_cents: "5999", final_price_in_cents: "1499", formatted_final_price: "$14.99", discount_pct: 75,
  active_discounts: [{ discount_amount: "4500", discount_end_date: end.getTime() / 1000 }],
};
const item = {
  appid: 1174180, success: 1, name: "Red Dead Redemption 2",
  purchase_options: [
    { bundleid: 45752, discount_pct: 80 },
    { ...purchase, recurrence_info: { packageId: 5 }, final_price_in_cents: "799" },
    { ...purchase, purchase_option_name: "Ultimate Edition", final_price_in_cents: "1999" },
    purchase,
  ],
};

test("uses the base game's USD price and exact sale deadline", () => {
  assert.deepEqual(parseSteamStoreGame(item, now), {
    name: "Red Dead Redemption 2",
    regularPriceUsdCents: 5999,
    sale: { priceUsdCents: 1499, percent: 75, endsAt: end.toISOString() },
  });
  assert.equal(steamSaleDaysLeft(end.toISOString(), now), 7);
});

test("clears ended Steam discounts and leaves undated offers available for manual entry", () => {
  const withPurchase = (option: typeof purchase) => parseSteamStoreGame({
    ...item, purchase_options: [option],
  }, now);
  assert.deepEqual(withPurchase({ ...purchase, final_price_in_cents: "5999", discount_pct: 0 }), {
    name: item.name, sale: null, regularPriceUsdCents: 5999,
  });
  assert.deepEqual(parseSteamStoreGame(item, end), {
    name: item.name, sale: null, regularPriceUsdCents: 5999,
  });
  assert.equal(parseSteamStoreGame({ ...item, is_free: true }, now)?.regularPriceUsdCents, 0);
  assert.equal(withPurchase({ ...purchase, formatted_final_price: "19,99€" })?.regularPriceUsdCents, null);
  assert.equal(withPurchase({ ...purchase, formatted_final_price: "19,99€" })?.sale, null);
  assert.deepEqual(withPurchase({ ...purchase, active_discounts: [] })?.sale, {
    priceUsdCents: 1499, percent: 75, endsAt: null,
  });
  assert.equal(parseSteamStoreGame({ ...item, success: 2 }, now), null);
});

test("accepts Steam links or app IDs and keeps a manual sale through its last local day", () => {
  assert.equal(parseSteamAppId("https://store.steampowered.com/app/1174180/Red_Dead_Redemption_2/"), 1174180);
  assert.equal(parseSteamAppId("1174180"), 1174180);
  assert.equal(parseSteamAppId("https://store.steampowered.com.example/app/1174180/"), null);
  assert.equal(manualSteamDeadline("2026-02-29"), null);
  const manual = manualSteamDeadline("2026-11-30");
  assert.equal(manual, "2026-11-30T16:00:00.000Z");
  assert.equal(steamSaleDaysLeft(manual!, now), 6);
});

test("checks legacy missing prices once and keeps confirmed prices or unavailable results", () => {
  const { items } = normalizeSteamWishlist({ items: [
    { id: "legacy", name: "Legacy game", appId: 1 },
    { id: "placeholder", name: "Missing price", appId: 2, regularPriceUsdCents: null },
    { id: "free", name: "Free game", appId: 3, regularPriceUsdCents: 0 },
    { id: "unavailable", name: "Unavailable game", appId: 4, regularPriceUsdCents: null, regularPriceChecked: true },
    { id: "unlinked", name: "Unlinked game" },
  ] });
  assert.deepEqual(items.filter(needsSteamPriceCheck).map((item) => item.id), ["legacy", "placeholder"]);
});
