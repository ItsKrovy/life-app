import { createModuleStore } from "@/lib/module-store";
import { SPEND_STEAM_WISHLIST_PATH } from "./paths";
import { checkMissingSteamPrices } from "./steam-wishlist.functions";
import { emptySteamWishlist, normalizeSteamWishlist } from "./steam-wishlist";

export const steamWishlistStore = createModuleStore({
  id: "steam-wishlist",
  title: "Steam-ийн авах жагсаалт",
  blobPath: SPEND_STEAM_WISHLIST_PATH,
  localKey: "life:steam-wishlist-v1",
  defaultValue: emptySteamWishlist,
  normalize: normalizeSteamWishlist,
  getUpdatedAt: (wishlist) => wishlist.updatedAt,
});

let pendingPriceCheck: Promise<void> | undefined;
export function syncMissingSteamPrices() {
  return pendingPriceCheck ??= checkMissingSteamPrices()
    .then(() => steamWishlistStore.refresh())
    .finally(() => { pendingPriceCheck = undefined; });
}
