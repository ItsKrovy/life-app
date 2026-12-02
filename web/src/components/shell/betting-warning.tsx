import { Link } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { pendingBets } from "@/modules/spend/lib/bets";

export function BettingWarning() {
  const { data } = useAppData();
  const count = useMemo(() => pendingBets(data).length, [data]);
  if (count === 0) return null;

  const label = `${count} бооцоо шийдээгүй байна`;
  return (
    <Button asChild variant="outline" className="space-betting-warning">
      <Link
        to="/$module/$"
        params={{ module: "spend", _splat: "betting" }}
        aria-label={label}
        title={label}
      >
        <TriangleAlert aria-hidden="true" />
        <span className="space-betting-warning-label">Шийдээгүй бооцоо</span>
        <span className="space-betting-warning-count">{count}</span>
      </Link>
    </Button>
  );
}
