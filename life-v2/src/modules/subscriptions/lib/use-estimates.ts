import { useEffect, useState } from "react";
import { estimateBills } from "./fx.functions";
import type { SubscriptionsData } from "./types";
export function useEstimates(data: SubscriptionsData) {
  const [result, setResult] = useState<{
    source: SubscriptionsData;
    value: SubscriptionsData;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () =>
      estimateBills({ data })
        .then((value) => {
          if (active) setResult({ source: data, value });
        })
        .catch(() => {
          if (active)
            setResult({
              source: data,
              value: {
                ...data,
                fxStatus: {
                  lastSuccessfulRefreshAt: null,
                  isStale: true,
                  staleDays: 0,
                },
              },
            });
        });
    if (!data.bills.some((b) => b.currency && b.currency !== "MNT")) return;
    void refresh();
    const timer = setInterval(refresh, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [data]);
  return result?.source === data ? result.value : data;
}
