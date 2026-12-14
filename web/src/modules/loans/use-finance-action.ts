import { useRef, useState } from "react";
import { refreshCloudSync } from "@/modules/savings/lib/planner-store";
import { spendStore } from "@/modules/spend/lib/store";
import { submitFinanceChange } from "@/modules/spend/lib/finance-allocation.functions";
import type { FinanceChange } from "@/modules/spend/lib/finance-allocation";

type WithoutOperation<T> = T extends { operationId: string } ? Omit<T, "operationId"> : never;
export type FinanceAction = WithoutOperation<FinanceChange>;

export function useFinanceAction() {
  const request = useRef<{ fingerprint: string; operationId: string } | null>(null);
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);

  async function submit(action: FinanceAction) {
    if (running.current) return null;
    running.current = true;
    setPending(true);
    setError("");
    const fingerprint = JSON.stringify(action);
    const operationId = request.current?.fingerprint === fingerprint
      ? request.current.operationId : crypto.randomUUID();
    request.current = { fingerprint, operationId };
    try {
      const result = await submitFinanceChange({ data: { ...action, operationId } });
      if (action.action !== "suggest-loans")
        await Promise.allSettled([spendStore.refresh(), ...(action.action === "deposit-expense" ? [refreshCloudSync()] : [])]);
      if (!result.ok) {
        if (result.status < 500) request.current = null;
        setUncertain(action.action !== "suggest-loans" && result.status >= 500);
        setError(result.error);
        return null;
      }
      request.current = null;
      setUncertain(false);
      return result;
    } catch {
      setUncertain(action.action !== "suggest-loans");
      setError("Хүсэлтийг баталгаажуулж чадсангүй. Дахин оролдоно уу.");
      return null;
    } finally {
      running.current = false;
      setPending(false);
    }
  }
  return { submit, pending, error, uncertain };
}
