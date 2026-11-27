import { coordinatorEnabled, coordinatorRequest, documentsConfigured, readCoordinatedHead, RevisionConflict } from "@/lib/coordinator-client";
import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { sameJson } from "@/lib/merge";
import { hash, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import { SPEND_STEAM_WISHLIST_PATH } from "./paths";
import { fetchSteamGames, type SteamStoreGame } from "./steam-store.server";
import { needsSteamPriceCheck, normalizeSteamSale, normalizeSteamWishlist, type SteamWish, type SteamWishChange } from "./steam-wishlist";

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

async function updateWishlist(update: (items: SteamWish[]) => SteamWish[], now: Date,
  operation?: { id: string; commandHash: string }) {
  return modifyDocument(SPEND_STEAM_WISHLIST_PATH, (row) => {
    const current = fromDocument(row?.payload);
    const items = update(current.items);
    if (sameJson(items, current.items)) return { save: null, value: current };
    const updatedAt = new Date(Math.max(now.getTime(), (row?.updatedAt.getTime() ?? 0) + 1));
    const data = { updatedAt: updatedAt.toISOString(), items };
    const payload = { updatedAt: data.updatedAt, data, ...(operation && { wishlistChangeHash: operation.commandHash }) };
    return { save: { payload, updatedAt }, value: data };
  }, operation ? "ui" : "system", operation?.id);
}

type WishFields = Pick<SteamWish, "name" | "manualSale">;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readFields(value: unknown): WishFields {
  const fields = record(value);
  if (!fields || typeof fields.name !== "string" || !fields.name.trim())
    throw new ProtocolError(400, "Тоглоомын нэрийг оруулна уу.");
  const sale = normalizeSteamSale(fields.manualSale);
  if (!sale && fields.manualSale !== null)
    throw new ProtocolError(400, "Хямдралын хувь, үнэ, хугацааг шалгана уу.");
  return { name: fields.name, manualSale: sale };
}

async function readMobileChange(request: Request) {
  const raw = await request.text();
  if (raw.length > 8192) throw new ProtocolError(413, "Хүсэлт хэт том байна.");
  let input: Record<string, unknown> | null;
  try { input = record(JSON.parse(raw)); }
  catch { throw new ProtocolError(400, "Хүсэлтийн мэдээлэл буруу байна."); }
  if (!input || typeof input.operationId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.operationId) ||
      typeof input.id !== "string" || !input.id || input.id.length > 256)
    throw new ProtocolError(400, "Хүсэлтийн мэдээлэл буруу байна.");

  const expected = readFields(input.expected);
  const game = input.game === null ? null : readFields(input.game);
  if (game && game.name !== expected.name) {
    game.name = game.name.trim();
    if (game.name.length > 160) throw new ProtocolError(400, "Тоглоомын нэр 160 тэмдэгтээс хэтэрч болохгүй.");
  }
  return { operationId: input.operationId, id: input.id, expected, game };
}

async function changeMobileWishlist(change: Awaited<ReturnType<typeof readMobileChange>>) {
  const { id, expected, game, operationId } = change;
  const commandHash = await hash({ id, expected, game });
  const coordinated = coordinatorEnabled();
  async function accepted() {
    if (!coordinated) return false;
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(SPEND_STEAM_WISHLIST_PATH)}&operationId=${encodeURIComponent(operationId)}`,
    );
    if (!receipt) return false;
    if (record(receipt.snapshot.payload)?.wishlistChangeHash !== commandHash)
      throw new ProtocolError(409, "Энэ хадгалах хүсэлтийг өмнө нь ашигласан байна.");
    return true;
  }
  if (await accepted()) return;
  try {
    await updateWishlist((items) => {
      const current = items.find(item => item.id === id);
      if (!current && !game) return items;
      const conflict = new ProtocolError(409, "Тоглоомыг өөр төхөөрөмжөөс өөрчилсөн байна. Жагсаалтаа шинэчлээд дахин оролдоно уу.");
      if (!current) throw conflict;
      const nameChanged = !game || game.name !== expected.name;
      const saleChanged = !game || !sameJson(game.manualSale, expected.manualSale);
      if ((nameChanged && current.name !== expected.name && current.name !== game?.name) ||
          (saleChanged && !sameJson(current.manualSale, expected.manualSale) && !sameJson(current.manualSale, game?.manualSale)))
        throw conflict;
      if (!game) return items.filter(item => item.id !== id);
      if (saleChanged && !sameJson(current.manualSale, game.manualSale) && game.manualSale &&
          (!game.manualSale.endsAt || Date.parse(game.manualSale.endsAt) <= Date.now()))
        throw new ProtocolError(400, "Хямдрал дуусах өдрийг шалгана уу.");
      return items.map(item => item.id === id ? {
        ...item, name: nameChanged ? game.name : item.name,
        manualSale: saleChanged ? game.manualSale : item.manualSale,
      } : item);
    }, new Date(), { id: operationId, commandHash });
  } catch (error) {
    if (!await accepted()) throw error;
  }
}

export async function handleSteamWishlistMobile(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Хандах эрхгүй байна." }, 401);
  if (!documentsConfigured()) return reply({ ok: false, error: "Хүсэлтийн жагсаалтыг түр засах боломжгүй байна." }, 503);
  try {
    const change = await readMobileChange(request);
    await changeMobileWishlist(change);
    return reply({ ok: true, id: change.id });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    if (error instanceof RevisionConflict)
      return reply({ ok: false, error: "Жагсаалтаа шинэчлээд дахин оролдоно уу." }, 409);
    return reply({ ok: false, error: "Өөрчлөлт хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин оролдоно уу." }, 503);
  }
}

export async function changeSteamWishlist(change: SteamWishChange) {
  const now = new Date();
  if (change.action === "remove") return updateWishlist((items) => items.filter((item) => item.id !== change.id), now);
  if (change.action === "discount") {
    return updateWishlist((items) => {
      if (!items.some((item) => item.id === change.id)) throw new Error("Энэ тоглоомыг таны хүсэлтээс хассан.");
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
  if (!name) throw new Error("Steam энэ тоглоомыг олж чадаагүй. Холбоог шалгана уу эсвэл тоглоомын нэрийг оруулна уу.");
  return updateWishlist((items) => {
    if (items.some((item) => item.id === change.id)) return items;
    if (change.appId !== null && items.some((item) => item.appId === change.appId)) {
      throw new Error("Энэ тоглоом аль хэдийн таны хүсэлт жагсаалтад байна.");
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
