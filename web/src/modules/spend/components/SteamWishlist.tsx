import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataBoundary } from "@/components/ui/data-loading";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { convert } from "@/lib/fx/calculations";
import type { ExchangeRate } from "@/lib/fx/types";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import {
  activeSteamSale, manualSteamDeadline, needsSteamPriceCheck, parseSteamAppId, steamSaleDaysLeft, steamSaleLastDay,
  type SteamWish, type SteamWishChange,
} from "../lib/steam-wishlist";
import { steamWishlistStore, syncMissingSteamPrices } from "../lib/steam-wishlist-store";
import { updateSteamWish } from "../lib/steam-wishlist.functions";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const mnt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const deadline = new Intl.DateTimeFormat("mn-MN", {
  timeZone: DEFAULT_TIME_ZONE, dateStyle: "medium", timeStyle: "short",
});

function SteamWishDialog({ action, item, trigger }: {
  action: SteamWishChange["action"];
  item?: SteamWish;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const title = action === "add" ? "Steam тоглоом нэмнэ үү" : action === "remove" ? "Тоглоомыг устгах" : "Хямдрал тогтооно";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {action === "add" ? "Steam дэлгүүрийн холбоосыг хавсаргана эсвэл тоглоомын нэрийг оруулна уу." : item?.name}
        </DialogDescription>
        <SteamWishForm action={action} item={item} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SteamWishForm({ action, item, onSaved }: {
  action: SteamWishChange["action"];
  item?: SteamWish;
  onSaved: () => void;
}) {
  const fieldId = useId();
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const sale = item ? activeSteamSale(item, new Date())?.sale : undefined;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(change: SteamWishChange) {
    setPending(true);
    setError("");
    try {
      const result = await updateSteamWish({ data: change });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await steamWishlistStore.refresh();
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Авах жагсаалтыг хадгалж чадаагүй.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (action === "remove") {
      void save({ action, id });
    } else if (action === "add") {
      const link = String(fields.get("link") ?? "").trim();
      const appId = link ? parseSteamAppId(link) : null;
      const name = String(fields.get("name") ?? "").trim();
      if (link && !appId) setError("Steam дэлгүүрийн тоглоомын холбоосыг эсвэл тооны аппликейшний ID-ийг оруулна уу.");
      else if (!name && !appId) setError("Steam дэлгүүрийн холбоосыг эсвэл тоглоомын нэрийг оруулна уу.");
      else void save({ action, id, name, appId });
    } else {
      const endsAt = manualSteamDeadline(String(fields.get("deadline") ?? ""));
      if (!endsAt) {
        setError("Борлуулалтын сүүлчийн өдрийг оруулна уу.");
        return;
      }
      void save({ action, id, sale: {
        percent: Number(fields.get("percent")),
        priceUsdCents: Math.round(Number(fields.get("price")) * 100),
        endsAt,
      } });
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      {action === "add" && <>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-link"}>Steam дэлгүүрийн холбоос эсвэл аппликейшний ID</Label>
          <Input id={fieldId + "-link"} name="link" maxLength={400} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-name"}>Тоглоомын нэр</Label>
          <Input id={fieldId + "-name"} name="name" maxLength={160} />
        </div>
      </>}
      {action === "discount" && <>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-percent"}>Хямрал (%)</Label>
          <Input id={fieldId + "-percent"} name="percent" type="number" min="1" max="100" step="1" defaultValue={sale?.percent} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-price"}>Борлуулалтын үнэ (USD)</Label>
          <Input id={fieldId + "-price"} name="price" type="number" min="0" step="0.01" defaultValue={sale ? (sale.priceUsdCents / 100).toFixed(2) : undefined} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-deadline"}>Борлуулалтын сүүлийн өдөр (Улаанбаатар)</Label>
          <Input id={fieldId + "-deadline"} name="deadline" type="date" min={calendarDateInTimeZone()} defaultValue={sale?.endsAt ? steamSaleLastDay(sale.endsAt) : undefined} required />
        </div>
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {action === "discount" && item?.manualSale && (
          <Button type="button" variant="outline" disabled={pending} onClick={() => void save({ action, id, sale: null })}>
            Уулзсан гарын үнийн хөнгөлөлт
          </Button>
        )}
        <Button type="submit" variant={action === "remove" ? "destructive" : "default"} disabled={pending}>
          {pending ? "Хадгалж байна…" : action === "add" ? "Тоглоом нэмэх" : action === "remove" ? "Тоглоомыг устгах" : "Хямдралыг хадгалах"}
        </Button>
      </div>
    </form>
  );
}

type SteamBudget = { leftoverMnt: number | null; usdRate?: ExchangeRate; now: Date };

function SteamGames({ leftoverMnt, usdRate, now }: SteamBudget) {
  const wishlist = useSyncExternalStore(steamWishlistStore.subscribe, steamWishlistStore.get, steamWishlistStore.getServer);
  const missingPrices = wishlist.items.some(needsSteamPriceCheck);
  const [checkingPrices, setCheckingPrices] = useState(missingPrices);
  useEffect(() => {
    if (!missingPrices) return;
    let mounted = true;
    setCheckingPrices(true);
    void syncMissingSteamPrices()
      .catch(() => { /* Reopening or the scheduled Steam check can retry. */ })
      .finally(() => { if (mounted) setCheckingPrices(false); });
    return () => { mounted = false; };
  }, [missingPrices]);

  const rows = wishlist.items.map((item) => {
    const offer = activeSteamSale(item, now);
    return { item, offer, priceUsdCents: offer?.sale.priceUsdCents ?? item.regularPriceUsdCents };
  }).sort((a, b) =>
    (a.priceUsdCents ?? Number.MAX_VALUE) - (b.priceUsdCents ?? Number.MAX_VALUE),
  );

  let remaining = leftoverMnt;
  const estimates = rows.map((row) => {
    const amount = row.priceUsdCents === null ? null : row.priceUsdCents / 100;
    let converted: number | null = amount === 0 ? 0 : null;
    if (amount !== null && usdRate) {
      try { converted = Math.round(convert(amount, usdRate).convertedAmount); }
      catch { /* Keep the USD price available if conversion fails. */ }
    }
    let coverage: number | null = null;
    if (converted !== null && remaining !== null) {
      const covered = Math.min(converted, remaining);
      coverage = converted === 0 ? 100 : 100 * covered / converted;
      remaining -= covered;
    }
    return { ...row, amount, converted, coverage };
  });

  return (
    <section aria-label="Steam-ийн авах жагсаалт" className="grid gap-4 px-0.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Android сануулга нь борлуулалт дуусахаас 7 хоногийн өмнө эхэлнэ.</p>
        <SteamWishDialog action="add" trigger={<Button type="button"><Plus /> Тоглоом нэмэх</Button>} />
      </div>
      {wishlist.items.length === 0 ? <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
        Таны Steam хүсэлт жагсаалт хоосон байна.
      </p> : (
        <ul className="grid gap-3">
          {estimates.map(({ item, offer, amount, converted, coverage }) => {
            const sale = offer?.sale;
            const days = sale?.endsAt ? steamSaleDaysLeft(sale.endsAt, now) : null;
            return (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl border bg-card p-4">
                <div className="min-w-0 space-y-1">
                  <h2 className="font-semibold break-words">
                    {item.appId ? <a
                      href={`https://store.steampowered.com/app/${item.appId}/`}
                      target="_blank" rel="noreferrer" className="hover:underline"
                    >{item.name} <ExternalLink aria-hidden className="inline size-3" /></a> : item.name}
                  </h2>
                  {amount === null ? <p className="text-sm text-muted-foreground">
                    {checkingPrices && needsSteamPriceCheck(item) ? "Steam үнийг шалгаж байна…"
                      : item.appId && !item.checkedAt ? "Steam шалгалтыг хүлээж байна" : "Үнийн мэдээлэл алга"}
                  </p> : (
                    <p className="text-sm text-muted-foreground">
                      {sale && <><span className="font-medium text-foreground">{sale.percent}% хямд</span>{" · "}</>}
                      {usd.format(amount)} USD
                      {converted !== null && <> <strong className="text-foreground">≈ {mnt.format(converted)}₮</strong></>}
                    </p>
                  )}
                  {offer && <p className="text-sm text-muted-foreground">
                    {days === null ? "Дуусах огноо тодорхойгүй" : <strong className="text-foreground">
                      {days === 0 ? "Өнөөдөр дуусна" : `${days} хоног үлдлээ`}
                    </strong>}
                    {offer.sale.endsAt && <time dateTime={offer.sale.endsAt}>
                      {" · "}{offer.source === "manual" ? `Дуусах өдөр ${steamSaleLastDay(offer.sale.endsAt)}` : deadline.format(new Date(offer.sale.endsAt))}
                    </time>}
                    {offer.source === "manual" && " · Гараар бүртгэсэн"}
                  </p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <SteamWishDialog action="discount" item={item} trigger={<Button type="button" variant="outline" size="sm">
                    {item.manualSale ? "Хямдрал засах" : "Хямдрал нэмэх"}
                  </Button>} />
                  <SteamWishDialog action="remove" item={item} trigger={<Button type="button" variant="ghost" size="icon-sm" aria-label={`Хасах ${item.name}`}>
                    <Trash2 />
                  </Button>} />
                </div>
                {coverage !== null && (
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-muted/40"
                    role="progressbar"
                    aria-label={`Үлдсэн даатгал ${item.name}`}
                    aria-valuenow={Math.floor(coverage)}
                  >
                    <div className="h-full rounded-full bg-green-600 dark:bg-green-500" style={{ width: `${coverage}%` }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function SteamWishlist(budget: SteamBudget) {
  return <DataBoundary source={steamWishlistStore} label="Steam хүсэлт жагсаалтыг ачаалал…" layout="list">
    <SteamGames {...budget} />
  </DataBoundary>;
}
