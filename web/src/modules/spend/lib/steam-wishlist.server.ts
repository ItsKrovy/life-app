import { coordinatorEnabled, readCoordinatedHead } from "@/lib/coordinator-client";
import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { sameJson } from "@/lib/merge";
import { SPEND_STEAM_WISHLIST_PATH } from "./paths";
import { fetchSteamGames, type SteamStoreGame } from "./steam-store.server";
import { needsSteamPriceCheck, normalizeSteamWishlist, type SteamWish, type SteamWishChange } from "./steam-wishlist";

function fromDocument(payload: unknown) {
  return normalizeSteamWishlist(
    payload && typeof payload === "object" && "data" in payload ? payload.data : payload,
  );
}

export async function loadSteamWishlist() {
  const head = coordinatorEnabled()
    ? await readCoordinatedHead(SPEND_STEAM_WISHLIST_PATH)
    : await loadDocument(SPEND_STEAM_WISHLIST_PATH);
  return fromDocument(head?.deleted ? null : head?.payload);
}

async function updateWishlist(update: (items: SteamWish[]) => SteamWish[], now: Date) {
  return modifyDocument(SPEND_STEAM_WISHLIST_PATH, (row) => {
    const current = fromDocument(row?.payload);
    const items = update(current.items);
    if (sameJson(items, current.items)) return { save: null, value: current };
    const updatedAt = new Date(Math.max(now.getTime(), (row?.updatedAt.getTime() ?? 0) + 1));
    const data = { updatedAt: updatedAt.toISOString(), items };
    return { save: { payload: { updatedAt: data.updatedAt, data }, updatedAt }, value: data };
  });
}

export async function changeSteamWishlist(change: SteamWishChange) {
  const now = new Date();
  if (change.action === "remove") return updateWishlist((items) => items.filter((item) => item.id !== change.id), now);
  if (change.action === "discount") {
    return updateWishlist((items) => {
      if (!items.some((item) => item.id === change.id)) throw new Error("This game was removed from your wishlist.");
      return items.map((item) => item.id === change.id ? { ...item, manualSale: change.sale } : item);
    }, now);
  }

  let game: SteamStoreGame | undefined;
  if (change.appId !== null) {
    try {
      game = (await fetchSteamGames([change.appId], now)).get(change.appId);
    } catch (error) {
      console.error("Steam lookup while adding wishlist game failed", error);
    }
  }
  const name = change.name || game?.name.slice(0, 160);
  if (!name) throw new Error("Steam couldn’t find this game. Check the link or enter a game name.");
  return updateWishlist((items) => {
    if (items.some((item) => item.id === change.id)) return items;
    if (change.appId !== null && items.some((item) => item.appId === change.appId)) {
      throw new Error("This game is already on your wishlist.");
    }
    return [...items, {
      id: change.id,
      name,
      appId: change.appId,
      manualSale: null,
      steamSale: game?.sale ?? null,
      regularPriceUsdCents: game?.regularPriceUsdCents ?? null,
      ...(game && { regularPriceChecked: true as const }),
      checkedAt: game ? now.toISOString() : null,
    }];
  }, now);
}

export async function checkSteamWishlist(now: Date, missingPricesOnly = false) {
  const current = await loadSteamWishlist();
  const candidates = missingPricesOnly ? current.items.filter(needsSteamPriceCheck) : current.items;
  const appIds = [...new Set(candidates.flatMap((item) => item.appId === null ? [] : [item.appId]))];
  const batches: number[][] = [];
  for (let i = 0; i < appIds.length; i += 40) batches.push(appIds.slice(i, i + 40));
  const responses = await Promise.allSettled(batches.map((batch) => fetchSteamGames(batch, now)));
  const games = new Map<number, SteamStoreGame>();
  for (const result of responses) {
    if (result.status === "fulfilled") {
      for (const [id, game] of result.value) games.set(id, game);
    } else {
      console.error("Steam wishlist lookup failed", result.reason);
    }
  }
  if (games.size) {
    const checkedAt = now.toISOString();
    const checkedItems = new Map(candidates.map((item) => [item.id, item]));
    await updateWishlist((items) => items.map((item) => {
      const previous = checkedItems.get(item.id);
      const game = item.appId === null ? undefined : games.get(item.appId);
      if (!game || !previous || previous.appId !== item.appId ||
        (missingPricesOnly && !needsSteamPriceCheck(item)) ||
        (item.checkedAt && item.checkedAt > checkedAt)) return item;
      return {
        ...item,
        steamSale: game.sale,
        regularPriceUsdCents: game.regularPriceUsdCents,
        regularPriceChecked: true,
        checkedAt,
      };
    }), now);
  }
  return { checked: games.size, unavailable: appIds.length - games.size };
}
