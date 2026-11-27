import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";

export type SteamSale = {
  percent: number;
  priceUsdCents: number;
  endsAt: string | null;
};

export type SteamWish = {
  id: string;
  name: string;
  appId: number | null;
  manualSale: SteamSale | null;
  steamSale: SteamSale | null;
  regularPriceUsdCents: number | null;
  // Distinguishes an older missing price from a confirmed unavailable price.
  regularPriceChecked?: true;
  checkedAt: string | null;
};

export type SteamWishlist = { updatedAt: string; items: SteamWish[] };

export type SteamWishChange =
  | { action: "add"; id: string; name: string; appId: number | null }
  | { action: "discount"; id: string; sale: SteamSale | null }
  | { action: "remove"; id: string };

export function parseSteamAppId(value: string): number | null {
  const input = value.trim();
  if (/^\d+$/.test(input)) return validSteamAppId(Number(input)) ? Number(input) : null;
  try {
    const url = new URL(input);
    if (!["https:", "http:"].includes(url.protocol) || url.hostname !== "store.steampowered.com") return null;
    const id = Number(/^\/(?:agecheck\/)?app\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]);
    return validSteamAppId(id) ? id : null;
  } catch {
    return null;
  }
}

function validSteamAppId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0xffffffff;
}

export function normalizeSteamPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function normalizeSteamSale(raw: unknown): SteamSale | null {
  if (!raw || typeof raw !== "object") return null;
  const { percent, priceUsdCents, endsAt } = raw as SteamSale;
  if (!Number.isInteger(percent) || percent <= 0 || percent > 100 ||
    normalizeSteamPrice(priceUsdCents) === null ||
    (endsAt !== null && (typeof endsAt !== "string" || !Number.isFinite(Date.parse(endsAt))))) return null;
  return { percent, priceUsdCents, endsAt: endsAt === null ? null : new Date(endsAt).toISOString() };
}

export function emptySteamWishlist(): SteamWishlist {
  return { updatedAt: "", items: [] };
}

export function normalizeSteamWishlist(raw: unknown): SteamWishlist {
  if (!raw || typeof raw !== "object") return emptySteamWishlist();
  const { updatedAt, items } = raw as SteamWishlist;
  return {
    updatedAt: typeof updatedAt === "string" ? updatedAt : "",
    items: Array.isArray(items) ? items.filter((item) =>
      item && typeof item.id === "string" && typeof item.name === "string" && item.name.trim(),
    ).map((item) => ({
      id: item.id,
      name: item.name,
      appId: validSteamAppId(item.appId) ? item.appId : null,
      manualSale: normalizeSteamSale(item.manualSale),
      steamSale: normalizeSteamSale(item.steamSale),
      regularPriceUsdCents: normalizeSteamPrice(item.regularPriceUsdCents),
      ...(item.regularPriceChecked === true && { regularPriceChecked: true as const }),
      checkedAt: typeof item.checkedAt === "string" ? item.checkedAt : null,
    })) : [],
  };
}

export function parseSteamWishChange(change: SteamWishChange): SteamWishChange {
  if (!change || typeof change.id !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(change.id)) throw new Error("Авах жагсаалтын хүчингүй зүйл.");
  if (change.action === "remove") return change;
  if (change.action === "add" && typeof change.name === "string" &&
    change.name.trim().length <= 160 && (change.appId === null || validSteamAppId(change.appId)) &&
    (change.name.trim() || change.appId)) return { ...change, name: change.name.trim() };
  if (change.action === "discount") {
    if (change.sale === null) return change;
    const sale = normalizeSteamSale(change.sale);
    if (sale?.endsAt && Date.parse(sale.endsAt) > Date.now()) return { ...change, sale };
    throw new Error("Үнэгүй хөнгөлөлт, үнэ болон ирээдүйн хугацааг оруулна уу.");
  }
  throw new Error("Тоглоомын нэр эсвэл Steam дэлгүүрийн холбоосыг оруулна уу.");
}

export function needsSteamPriceCheck(item: SteamWish) {
  return item.appId !== null && item.regularPriceUsdCents === null && !item.regularPriceChecked;
}

export function activeSteamSale(item: SteamWish, now: Date) {
  for (const [source, sale] of [["manual", item.manualSale], ["steam", item.steamSale]] as const) {
    if (sale && (!sale.endsAt || Date.parse(sale.endsAt) > now.getTime())) return { source, sale };
  }
  return null;
}

export function steamSaleLastDay(endsAt: string) {
  return calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(Date.parse(endsAt) - 1));
}

export function steamSaleDaysLeft(endsAt: string, now: Date) {
  return (Date.parse(steamSaleLastDay(endsAt)) - Date.parse(calendarDateInTimeZone(DEFAULT_TIME_ZONE, now))) / 86_400_000;
}

export function manualSteamDeadline(lastDay: string): string | null {
  const date = new Date(lastDay + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== lastDay) return null;
  // Ulaanbaatar is UTC+8. The entered date stays on sale through local midnight.
  return new Date(date.getTime() + 16 * 3_600_000).toISOString();
}
