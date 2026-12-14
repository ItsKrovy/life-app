import { DataLoading } from "@/components/ui/data-loading";
import { useSyncExternalStore } from "react";
import { useEstimates } from "./lib/use-estimates";
import { estimateLabel, monthlyCost, upcomingSchedules } from "./lib/calc";
import { formatRefillTime, hourlyRefill } from "./lib/hourly";
import { formatPeriod, servicePeriod } from "./lib/period";
import { subscriptionsStore } from "./lib/store";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { buildSpendView } from "@/modules/spend/lib/mobile-snapshot";
import { formatMNT } from "@/lib/format";
export function SubscriptionsWidget() {
  const rawData = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(rawData);
  const { data: spendData } = useAppData();
  const active = data.bills.filter((b) => !b.paused);
  const next = upcomingSchedules(data)[0];
  const forecast = next?.hourlyCredit && hourlyRefill(next.hourlyCredit);
  const period = next ? servicePeriod(next) : null;
  const reserved = spendData
    ? buildSpendView(spendData, new Date(), data).billAdvice?.reservedFund
    : null;
  if (isLoading) return <DataLoading label="Төлбөрийн тооцоо…" compact />;
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold text-foreground">
        {estimateLabel(monthlyCost(active))}
        <span className="text-xs font-normal text-muted-foreground"> / сар</span>
      </p>
      <p className="text-xs text-muted-foreground">
        {reserved?.required != null
          ? `Нөөцөлсөн сан: ${formatMNT(reserved.required)} нөөцлөх шаардлагатай${(reserved.drawn ?? 0) > 0 ? ` · ${formatMNT(reserved.drawn ?? 0)} сангаас татсан` : ""}. `
          : reserved?.status === "no_cycle"
            ? "Нөөцөлсөн санг төсвийн мөчлөг эхэлмэгц тооцно. "
            : ""}
        {next && forecast
          ? `Дараагийн төлбөрийн хугацаа · ${next.name} · ${formatRefillTime(forecast.dueAt)}`
          : next
          ? `Дараагийн төлөгдөөгүй төлбөр: ${next.name} · ${next.nextDue}${period ? ` · бүрэлдэхүүн ${formatPeriod(period.start, period.end)}` : ""}`
          : "Цахилгаан, интернет, өдөр тутмын захиалгаа нэмнэ үү."}
      </p>
    </div>
  );
}
