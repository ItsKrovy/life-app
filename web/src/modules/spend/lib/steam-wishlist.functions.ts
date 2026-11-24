import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { changeSteamWishlist, checkSteamWishlist } from "./steam-wishlist.server";
import { parseSteamWishChange } from "./steam-wishlist";

export const updateSteamWish = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parseSteamWishChange)
  .handler(async ({ data }) => {
    try {
      await changeSteamWishlist(data);
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : "Couldn’t save the wishlist." };
    }
  });

export const checkMissingSteamPrices = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(() => checkSteamWishlist(new Date(), true));
