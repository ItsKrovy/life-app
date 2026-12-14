import { Link } from "@tanstack/react-router";
import { Wallet, ArrowUpRight } from "lucide-react";
import { SpendWidget } from "@/modules/spend/widget";
import { LoanWidget } from "@/modules/loans/overview";
import { SavingsWidget } from "@/modules/savings/widget";
import { SubscriptionsWidget } from "@/modules/subscriptions/widget";
import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
export function FinanceCard() {
  return <article className="v2-module-card module-finance">
    <Link to="/$module" params={{ module: "finance" }} className="v2-module-top">
      <span className="v2-module-icon"><Wallet size={23} /></span><h3>Таны мөнгө, нэг харахад</h3><ArrowUpRight size={19} />
    </Link>
    <p>Зарлага, хадгаламж, зээл, төлбөрийн тойм.</p>
    <div className="finance-overview">
      {([["spend", "TODAY’S SPENDING", SpendWidget], ["savings", "ХАДГАЛАМЖ", SavingsWidget], ["loans", "ЗЭЭЛ", LoanWidget], ["subscriptions", "UPCOMING BILLS", SubscriptionsWidget]] as const).map(([id, label, Widget]) =>
        <section key={id} className="v2-widget">
          <Link to="/$module" params={{ module: id }} className="mb-3 inline-flex items-center gap-2 font-semibold">{label}<ArrowUpRight size={14} /></Link>
          <ModuleDataBoundary module={id === "loans" ? "spend" : id} compact><Widget /></ModuleDataBoundary>
        </section>)}
    </div>
  </article>;
}
