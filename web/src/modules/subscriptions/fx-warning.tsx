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
        {change.currency}-ийн ханш өчигдрөөс {changeNumber.format(change.amount)} ₮-өөр {cheaper ? "буурсан" : "өссөн"}.
        {cheaper ? " Төлбөрийн төгрөгөөрх дүн багассан." : " Төлбөрийн төгрөгөөрх дүн өссөн."}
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
      setError(cause instanceof Error ? cause.message : "Шинэчлэлт бүтэлгүйтлээ");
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
              Ханшийн мэдээлэл
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Одоогийн валютын ханш</DialogTitle>
            <DialogDescription>
              Гадаад валютаарх төлбөрийг төгрөгөөр тооцохдоо ХХБ-ны бэлэн бус зарах ханшийг ашиглана. Картаас суутгах бодит дүн өөр байж болно.
            </DialogDescription>
            <p className={`text-sm ${healthy ? "text-emerald-300" : "text-amber-300"}`}>
              {text}
              {status?.isStale && status.lastSuccessfulRefreshAt
                ? ". Тойм нь хамгийн сүүлд хадгалагдсан ханшийг ашигладаг."
                : ""}
            </p>
            {status?.rates?.length ? (
              <div className="space-y-3">
                {status.rates.map((rate) => (
                  <div key={rate.baseCurrency} className="rounded-xl border border-border p-3">
                    <p className="font-medium text-foreground">
                      1 {rate.baseCurrency} = {changeNumber.format(Number(rate.rate))} MNT
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">Ханшийн огноо: {rate.rateDate}</p>
                    {status.dailyChanges?.find((change) => change.currency === rate.baseCurrency) ? (
                      <RateChange change={status.dailyChanges.find((change) => change.currency === rate.baseCurrency)!} />
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">Өнөөдрийн байдлаар дээш болон доош хөдөлгөөн бүртгэгдээгүй.</p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Сүүлд шинэчилсэн: {new Date(rate.fetchedAt).toLocaleString("mn-MN", {
                        timeZone: "Asia/Ulaanbaatar",
                        dateStyle: "medium",
                        timeStyle: "short",
                      })} (Улаанбаатар)
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Хадгалсан ханш алга. Ханш татах бол «Одоо шинэчлэх» товчийг дарна уу.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Гадаад төлбөрийн валютын ханшийг энд харуулна. Бүх төлбөр төгрөгөөр бол ам.долларын ханшийг харуулна. Автомат шинэчлэл Улаанбаатарын цагаар 08:00–08:59-д хийгддэг. Ханшийг гараар шинэчилж болно.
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
          {refreshing ? "Шинэчлэлт…" : "Одоо шинэчлэх"}
        </Button>
      </div>
      {status?.dailyChanges?.map((change) => (
        <RateChange key={change.currency} change={change} />
      ))}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  ) : null;
}
