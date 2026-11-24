import type { SteamSale } from "./steam-wishlist";
import { normalizeSteamPrice, normalizeSteamSale } from "./steam-wishlist";

type PurchaseOption = {
  packageid?: number;
  bundleid?: number;
  recurrence_info?: unknown;
  purchase_option_name?: string;
  formatted_final_price?: string;
  final_price_in_cents?: string;
  original_price_in_cents?: string;
  discount_pct?: number;
  active_discounts?: { discount_amount?: string; discount_end_date?: number }[];
};

export type SteamStoreGame = {
  name: string;
  sale: SteamSale | null;
  regularPriceUsdCents: number | null;
};

type SteamStoreItem = {
  appid?: number;
  success?: number;
  name?: string;
  is_free?: boolean;
  purchase_options?: PurchaseOption[];
};

export function parseSteamStoreGame(item: SteamStoreItem, now: Date): SteamStoreGame | null {
  if (item.success !== 1 || typeof item.name !== "string" || !item.name.trim()) return null;
  if (item.is_free === true) return { name: item.name, sale: null, regularPriceUsdCents: 0 };
  const packages = (item.purchase_options ?? []).filter(
    (option) => option.packageid && !option.bundleid && !option.recurrence_info,
  );
  // The base game can appear after bundles, subscriptions or other editions.
  const option = packages.find((entry) => entry.purchase_option_name?.toLowerCase() === item.name?.toLowerCase()) ?? packages[0];
  const game: SteamStoreGame = { name: item.name, sale: null, regularPriceUsdCents: null };
  if (!option || !/^\$[\d,.]+(?: USD)?$/.test(option.formatted_final_price ?? "")) return game;
  const priceInCents = (value?: string) => /^\d+$/.test(value ?? "") ? normalizeSteamPrice(Number(value)) : null;
  const priceUsdCents = priceInCents(option.final_price_in_cents);
  game.regularPriceUsdCents = option.discount_pct
    ? priceInCents(option.original_price_in_cents)
    : priceUsdCents;
  if (!option.discount_pct || priceUsdCents === null) return game;

  const discountEnds = (option.active_discounts ?? [])
    .filter((discount) => Number(discount.discount_amount) > 0)
    .map((discount) => Number(discount.discount_end_date) * 1000);
  const end = Math.min(...discountEnds);
  if (Number.isFinite(end) && end > 0 && end <= now.getTime()) return game;
  const deadline = new Date(end);
  const endsAt = end > 0 && Number.isFinite(deadline.getTime()) ? deadline.toISOString() : null;
  return {
    ...game,
    sale: normalizeSteamSale({
      percent: option.discount_pct,
      priceUsdCents,
      endsAt,
    }),
  };
}

export async function fetchSteamGames(appIds: number[], now: Date) {
  const url = new URL("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/");
  url.searchParams.set("input_json", JSON.stringify({
    ids: appIds.map((appid) => ({ appid })),
    context: { country_code: "MN", language: "english" },
    data_request: { include_all_purchase_options: true },
  }));
  const response = await fetch(url, { signal: AbortSignal.timeout(7_000) });
  if (!response.ok) throw new Error(`Steam Store returned HTTP ${response.status}`);
  const body = await response.json() as { response?: { store_items?: SteamStoreItem[] } };
  if (!Array.isArray(body.response?.store_items)) throw new Error("Steam Store returned an unexpected response");

  const games = new Map<number, SteamStoreGame>();
  for (const item of body.response.store_items) {
    if (!item || typeof item.appid !== "number" || !appIds.includes(item.appid)) continue;
    const game = parseSteamStoreGame(item, now);
    if (game) games.set(item.appid, game);
  }
  return games;
}
