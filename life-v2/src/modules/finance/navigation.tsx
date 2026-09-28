import { Link } from "@tanstack/react-router";
export const financeIds = ["finance", "spend", "savings", "subscriptions"];
export function FinanceNavigation({ current }: { current: string }) {
  return <nav className="v2-subnav mb-4" aria-label="Finance">
    {[["spend", "Spend"], ["savings", "Saving"], ["subscriptions", "Bill"]].map(([id, label]) =>
      <Link key={id} to="/$module" params={{ module: id }}
        className={`v2-subnav-link ${current === id || (current === "finance" && id === "spend") ? "active" : ""}`}>{label}</Link>)}
  </nav>;
}
