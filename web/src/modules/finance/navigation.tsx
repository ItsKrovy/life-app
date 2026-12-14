import { Link } from "@tanstack/react-router";
import { Landmark, PiggyBank, ReceiptText, Wallet } from "lucide-react";

export const financeIds = ["finance", "spend", "savings", "loans", "subscriptions"];

const financeLinks = [
  { id: "spend", label: "Зарлага", Icon: Wallet },
  { id: "savings", label: "Хадгаламж", Icon: PiggyBank },
  { id: "loans", label: "Зээл", Icon: Landmark },
  { id: "subscriptions", label: "Төлбөр", Icon: ReceiptText },
];

export function FinanceNavigation({ current, className = "finance-navigation", linkClassName = "finance-navigation-link", label = "Санхүү" }: {
  current: string;
  className?: string;
  linkClassName?: string;
  label?: string;
}) {
  return (
    <nav className={className} aria-label={label}>
      {financeLinks.map(({ id, label, Icon }) => {
        const active = current === id || (current === "finance" && id === "spend");
        return (
          <Link
            key={id}
            to="/$module"
            params={{ module: id }}
            className={`${linkClassName}${active ? " active" : ""}`}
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
