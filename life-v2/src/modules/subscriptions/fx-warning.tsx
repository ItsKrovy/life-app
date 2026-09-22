import { warningText, type FxStatus } from "@/lib/fx/types";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { refreshExchangeRates } from "./lib/fx.functions";
export function FxWarning({ status }: { status?: FxStatus }) {
  const text = warningText(status);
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
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }
  return text ? (
    <div
      role="alert"
      className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1">{text}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-amber-400/30 text-amber-200 hover:bg-amber-400/10"
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Updating…" : "Update now"}
        </Button>
      </div>
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  ) : null;
}
