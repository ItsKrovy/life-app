import { useSyncExternalStore } from "react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { billingCycles } from "./lib/billing";
import type { ElectricityData } from "./lib/types";

const usage = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 2 });
const labels = {
  full: "Бүтэн мөчлөг",
  partial: "Хэсэгчилсэн мөчлөг",
  "in-progress": "Мөчлөг үргэлжилж байна",
  "missing-reading": "Хаалтын заалт дутуу",
};

export function BillingOverview({ data, today }: { data: ElectricityData; today: string }) {
  const subscriptions = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const cycles = billingCycles(data, subscriptions, today);
  return (
    <section className="life-surface space-y-4 p-4 sm:p-6" aria-labelledby="electricity-billing">
      <h2 id="electricity-billing" className="text-xl font-semibold">Төлбөрийн мөчлөг</h2>
      {cycles.length === 0 ? (
        <p className="text-sm text-muted-foreground">Хэрэглээг тооцоход дор хаяж хоёр заалт хэрэгтэй.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {cycles.map(cycle => (
            <li key={cycle.end} className="space-y-1 px-3 py-3">
              <p className="font-medium tabular-nums"><time dateTime={cycle.from}>{cycle.from}</time> – <time dateTime={cycle.to}>{cycle.to}</time></p>
              <p className="text-sm tabular-nums">
                {cycle.estimated && "Тооцоолсон хэрэглээ · "}{usage.format(cycle.kwh)} кВт·ц · {labels[cycle.status]}
                {(cycle.status === "full" || cycle.status === "partial") && (
                  <> · {cycle.billed === undefined ? "Төлбөр гараагүй" : `Нэхэмжилсэн ${money.format(cycle.billed)} MNT`}</>
                )}
              </p>
              {cycle.estimate !== undefined && (
                <p className="text-sm text-muted-foreground">
                  {cycle.cycleStart} – {cycle.end} бүтэн мөчлөгийн тооцоо · {usage.format(cycle.estimate)} кВт·ц
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
