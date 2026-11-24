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
const deadline = new Intl.DateTimeFormat("en-GB", {
  timeZone: DEFAULT_TIME_ZONE, dateStyle: "medium", timeStyle: "short",
});

function SteamWishDialog({ action, item, trigger }: {
  action: SteamWishChange["action"];
  item?: SteamWish;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const title = action === "add" ? "Add a Steam game" : action === "remove" ? "Remove game" : "Set a discount";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {action === "add" ? "Paste a Steam store link or enter a game name." : item?.name}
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
      setError(error instanceof Error ? error.message : "Couldn’t save the wishlist.");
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
      if (link && !appId) setError("Enter a Steam store game link or numeric app ID.");
      else if (!name && !appId) setError("Enter a Steam store link or a game name.");
      else void save({ action, id, name, appId });
    } else {
      const endsAt = manualSteamDeadline(String(fields.get("deadline") ?? ""));
      if (!endsAt) {
        setError("Enter the last day of the sale.");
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
          <Label htmlFor={fieldId + "-link"}>Steam store link or app ID</Label>
          <Input id={fieldId + "-link"} name="link" maxLength={400} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-name"}>Game name</Label>
          <Input id={fieldId + "-name"} name="name" maxLength={160} />
        </div>
      </>}
      {action === "discount" && <>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-percent"}>Discount (%)</Label>
          <Input id={fieldId + "-percent"} name="percent" type="number" min="1" max="100" step="1" defaultValue={sale?.percent} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-price"}>Sale price (USD)</Label>
          <Input id={fieldId + "-price"} name="price" type="number" min="0" step="0.01" defaultValue={sale ? (sale.priceUsdCents / 100).toFixed(2) : undefined} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId + "-deadline"}>Last day of sale (Ulaanbaatar)</Label>
          <Input id={fieldId + "-deadline"} name="deadline" type="date" min={calendarDateInTimeZone()} defaultValue={sale?.endsAt ? steamSaleLastDay(sale.endsAt) : undefined} required />
        </div>
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {action === "discount" && item?.manualSale && (
          <Button type="button" variant="outline" disabled={pending} onClick={() => void save({ action, id, sale: null })}>
            Clear manual discount
          </Button>
        )}
        <Button type="submit" variant={action === "remove" ? "destructive" : "default"} disabled={pending}>
          {pending ? "Saving…" : action === "add" ? "Add game" : action === "remove" ? "Remove game" : "Save discount"}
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
    <section aria-label="Steam wishlist" className="grid gap-4 px-0.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Android reminders start 7 days before a sale ends.</p>
        <SteamWishDialog action="add" trigger={<Button type="button"><Plus /> Add game</Button>} />
      </div>
      {wishlist.items.length === 0 ? <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
        Your Steam wishlist is empty.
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
                    {checkingPrices && needsSteamPriceCheck(item) ? "Checking Steam price…"
                      : item.appId && !item.checkedAt ? "Waiting for Steam check" : "Price unavailable"}
                  </p> : (
                    <p className="text-sm text-muted-foreground">
                      {sale && <><span className="font-medium text-foreground">{sale.percent}% off</span>{" · "}</>}
                      {usd.format(amount)} USD
                      {converted !== null && <> <strong className="text-foreground">≈ {mnt.format(converted)}₮</strong></>}
                    </p>
                  )}
                  {offer && <p className="text-sm text-muted-foreground">
                    {days === null ? "Steam hasn’t provided an end date" : <strong className="text-foreground">
                      {days === 0 ? "Ends today" : `${days} ${days === 1 ? "day" : "days"} left`}
                    </strong>}
                    {offer.sale.endsAt && <time dateTime={offer.sale.endsAt}>
                      {" · "}{offer.source === "manual" ? `Through ${steamSaleLastDay(offer.sale.endsAt)}` : deadline.format(new Date(offer.sale.endsAt))}
                    </time>}
                    {offer.source === "manual" && " · Manual"}
                  </p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <SteamWishDialog action="discount" item={item} trigger={<Button type="button" variant="outline" size="sm">
                    {item.manualSale ? "Edit discount" : "Add discount"}
                  </Button>} />
                  <SteamWishDialog action="remove" item={item} trigger={<Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${item.name}`}>
                    <Trash2 />
                  </Button>} />
                </div>
                {coverage !== null && (
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-muted/40"
                    role="progressbar"
                    aria-label={`Leftover coverage for ${item.name}`}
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
  return <DataBoundary source={steamWishlistStore} label="Loading Steam wishlist…" layout="list">
    <SteamGames {...budget} />
  </DataBoundary>;
}
