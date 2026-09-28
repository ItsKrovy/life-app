import { Link } from "@tanstack/react-router";
import { PiggyBank, ReceiptText, Wallet } from "lucide-react";

export const financeIds = ["finance", "spend", "savings", "subscriptions"];

const financeLinks = [
  { id: "spend", label: "Spend", Icon: Wallet },
  { id: "savings", label: "Saving", Icon: PiggyBank },
  { id: "subscriptions", label: "Bill", Icon: ReceiptText },
];

export function FinanceNavigation({ current }: { current: string }) {
  return (
    <nav className="finance-navigation" aria-label="Finance">
      {financeLinks.map(({ id, label, Icon }) => {
        const active = current === id || (current === "finance" && id === "spend");
        return (
          <Link
            key={id}
            to="/$module"
            params={{ module: id }}
            className={`finance-navigation-link${active ? " active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
