import { warningText, type FxStatus } from "@/lib/fx/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ArrowDown, ArrowUp, Info, RefreshCw } from "lucide-react";
import { useState } from "react";
import { refreshExchangeRates } from "./lib/fx.functions";
import { cacheBillRates } from "./lib/use-estimates";

const changeNumber = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 4,
});

function RateChange({ change }: { change: NonNullable<FxStatus["dailyChanges"]>[number] }) {
  const cheaper = change.direction === "down";
  const Icon = cheaper ? ArrowDown : ArrowUp;
  return (
    <p className={`mt-2 flex items-start gap-1.5 text-xs ${cheaper ? "text-emerald-300" : "text-red-300"}`}>
      <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span>
        {change.currency} value is {change.direction} {changeNumber.format(change.amount)} MNT
        {cheaper ? " · Good for you: lower bill cost" : " · Bad for you: higher bill cost"}
        {" compared with yesterday."}
      </span>
    </p>
  );
}

export function FxWarning({ status }: { status?: FxStatus }) {
  const text = warningText(status);
  const healthy = Boolean(status?.lastSuccessfulRefreshAt && !status.isStale);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const result = await refreshExchangeRates();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      cacheBillRates(result.rates);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }
  return text ? (
    <div
      role={healthy ? "status" : "alert"}
      className={`rounded-xl border p-3 text-sm ${
        healthy
          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
          : "border-amber-500/30 bg-amber-500/10 text-amber-300"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1">{text}</span>
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <Info className="h-3.5 w-3.5" />
              Rate info
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Current exchange rates</DialogTitle>
            <DialogDescription>
              Saved TDB non-cash sell rates used to estimate your foreign
              bills in Mongolian tögrög (MNT). Actual card charges may differ.
            </DialogDescription>
            <p className={`text-sm ${healthy ? "text-emerald-300" : "text-amber-300"}`}>
              {text}
              {status?.isStale && status.lastSuccessfulRefreshAt
                ? ". Estimates use the last saved rates."
                : ""}
            </p>
            {status?.rates?.length ? (
              <div className="space-y-3">
                {status.rates.map((rate) => (
                  <div key={rate.baseCurrency} className="rounded-xl border border-border p-3">
                    <p className="font-medium text-foreground">
                      1 {rate.baseCurrency} = {changeNumber.format(Number(rate.rate))} MNT
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">Rate date: {rate.rateDate}</p>
                    {status.dailyChanges?.find((change) => change.currency === rate.baseCurrency) ? (
                      <RateChange change={status.dailyChanges.find((change) => change.currency === rate.baseCurrency)!} />
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">No up or down movement reported for today.</p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Last refreshed: {new Date(rate.fetchedAt).toLocaleString("en-GB", {
                        timeZone: "Asia/Ulaanbaatar",
                        dateStyle: "medium",
                        timeStyle: "short",
                      })} (Ulaanbaatar)
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No saved rates are available. Use “Update now” to fetch rates.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Rates shown cover your foreign bill currencies, or USD when all bills
              are in MNT. Scheduled refresh runs during the 08:00–08:59 Ulaanbaatar
              morning window. You can also refresh using “Update now”.
            </p>
          </DialogContent>
        </Dialog>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={
            healthy
              ? "border-emerald-400/30 text-emerald-200 hover:bg-emerald-400/10"
              : "border-amber-400/30 text-amber-200 hover:bg-amber-400/10"
          }
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Updating…" : "Update now"}
        </Button>
      </div>
      {status?.dailyChanges?.map((change) => (
        <RateChange key={change.currency} change={change} />
      ))}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  ) : null;
}
