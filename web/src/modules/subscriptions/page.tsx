import { useEstimates } from "./lib/use-estimates";
import { FxWarning } from "./fx-warning";
import { BillRateChange } from "./bill-rate-change";
import { BillEditor, PaymentRecorder } from "./bill-editor";
import { formatPeriod, servicePeriod, suggestedServiceWindow } from "./lib/period";
import {
  AUTO_COVER_HORIZON_DAYS,
  billAdvice,
  isBillAutoCovered,
  isBillCovered,
  isHeldByReservedFund,
} from "./lib/advice";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  CalendarClock,
  Plus,
  Zap,
  Wifi,
  Tv,
  Pencil,
  Pause,
  Play,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { formatMNT } from "@/lib/format";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { buildSpendView } from "@/modules/spend/lib/mobile-snapshot";
import { subscriptionsStore as store } from "./lib/store";
import { type Bill, type Category } from "./lib/types";
import { electricityStatus } from "./lib/electricity";
import { applyBillEdit } from "./lib/edit";
import { billDiscountPercent, billOriginalAmount } from "./lib/discount";
import {
  billAmount,
  daysUntil,
  estimateLabel,
  monthlyCost,
  occurrenceId,
  recordPayment,
  todayKey,
  undoPayment,
} from "./lib/calc";
import { spendStore } from "@/modules/spend/lib/store";
import { applyEssentialCharge, releaseEssentialCharge } from "@/modules/spend/lib/reserved-expense";

const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const panel = "rounded-[20px] border border-border bg-card/50 p-5";
const presets = [
  { name: "Electricity", category: "Utilities", icon: Zap, essential: true },
  { name: "Internet", category: "Internet & phone", icon: Wifi, essential: true },
  { name: "Streaming", category: "Entertainment", icon: Tv, essential: false },
] as const;
function blankBill(name = "", category: Category = "Utilities", essential = false): Bill {
  const today = todayKey();
  return {
    id: crypto.randomUUID(),
    name,
    category,
    amount: 0,
    frequency: "monthly",
    nextDue: today,
    anchorDay: Number(today.slice(8)),
    serviceWindow: suggestedServiceWindow(category),
    paused: false,
    autopay: false,
    essential,
    notes: "",
  };
}
export function SubscriptionsPage() {
  const rawData = useSyncExternalStore(
    store.subscribe,
    store.get,
    store.getServer,
  );
  const { data, isLoading } = useEstimates(rawData);
  const { data: spendData } = useAppData();
  const displayEstimate = (value: number) => isLoading ? "Calculating…" : estimateLabel(value);
  const storage = useSyncExternalStore(
    store.subscribeStorage,
    store.getStorage,
    store.getServerStorage,
  );
  const [today, setToday] = useState(todayKey);
  const [editor, setEditor] = useState<Bill | null>(null);
  const [payment, setPayment] = useState<Bill | null>(null);
  const [filter, setFilter] = useState("active");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setToday(todayKey()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const active = data.bills.filter((b) => !b.paused);
  const monthly = monthlyCost(active);
  const occurrenceAdvice = billAdvice(data, null, today);
  const spendView = spendData ? buildSpendView(spendData, new Date(), data) : null;
  const coverage = spendView?.billAdvice;
  const fundCycle = coverage?.reservedFund.status === "active"
    && coverage.reservedFund.cycleStart
    && coverage.reservedFund.cycleEnd
    ? { startDate: coverage.reservedFund.cycleStart, endDate: coverage.reservedFund.cycleEnd }
    : null;
  const overdue = occurrenceAdvice.marked.filter((b) => b.daysUntil < 0);
  const paid = data.payments
    .filter((p) => p.paidOn.slice(0, 7) === today.slice(0, 7))
    .reduce((sum, p) => sum + p.amount, 0);
  const bills = data.bills
    .filter(
      (b) =>
        (filter === "all" || (filter === "paused" ? b.paused : !b.paused)) &&
        `${b.name} ${b.category}`.toLowerCase().includes(search.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(a.paused) - Number(b.paused) ||
        Number(isBillCovered(b, today, fundCycle)) - Number(isBillCovered(a, today, fundCycle)) ||
        a.nextDue.localeCompare(b.nextDue),
    );
  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <div>
          <p className="life-eyebrow">A little less to remember</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Bills & subscriptions
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Know what’s coming. Keep track of what’s paid.
          </p>
        </div>
        <Button onClick={() => setEditor(blankBill())}>
          <Plus className="h-4 w-4" />
          Add bill
        </Button>
      </header>
      <p className="text-xs text-muted-foreground" role="status">
        {storage.status === "synced"
          ? "Changes saved to cloud"
          : storage.status === "syncing"
            ? "Saving changes…"
            : storage.status === "loading" || storage.status === "boot"
              ? "Loading bills…"
              : storage.status === "conflict"
                ? "Choose which copy to keep in the sync dialog."
                : "Saved on this device · sync pending"}
        {storage.error ? ` · ${storage.error}` : ""}
      </p>
      {isLoading && <p className="text-xs text-muted-foreground" role="status">Loading bill estimates…</p>}
      <section className={panel} aria-label="Reserved Fund and bill commitments summary">
        <p className="life-eyebrow">Reserved Fund</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div><p className="text-xs text-muted-foreground">Still held</p><p className="mt-1 font-semibold">{coverage?.reservedFund.required == null ? "—" : formatMNT(coverage.reservedFund.required)}</p></div>
          <div><p className="text-xs text-muted-foreground">Drawn this cycle</p><p className="mt-1 font-semibold">{coverage?.reservedFund.drawn == null ? "—" : formatMNT(coverage.reservedFund.drawn)}</p></div>
          <div><p className="text-xs text-muted-foreground">Shortfall</p><p className="mt-1 font-semibold">{coverage?.reservedFund.shortfall == null ? "—" : formatMNT(coverage.reservedFund.shortfall)}</p></div>
          <div><p className="text-xs text-muted-foreground">Bill commitments</p><p className="mt-1 font-semibold">{coverage?.markedTotal == null ? "—" : formatMNT(coverage.markedTotal)}</p></div>
          <div><p className="text-xs text-muted-foreground">Spendable after commitments</p><p className="mt-1 font-semibold">{coverage?.spendableAfterBills == null ? "—" : formatMNT(coverage.spendableAfterBills)}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {coverage?.reservedFund.status === "no_cycle"
            ? "Start a financial cycle in Spend. Essential bills are then held out of that balance until a charge draws the fund."
            : coverage?.reservedFund.status === "incomplete"
              ? "The hold is incomplete because at least one essential bill has no MNT estimate."
              : coverage?.reservedFund.cycleStart && coverage.reservedFund.cycleEnd
                ? `${coverage.reservedFund.occurrenceCount} unpaid essential occurrence${coverage.reservedFund.occurrenceCount === 1 ? "" : "s"} held through ${coverage.reservedFund.cycleEnd}. A charge draws the fund and stays out of the spending limit. Bill commitments track the other bills.`
                : "Loading the current financial cycle…"}
        </p>
      </section>
      <section
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Bill overview"
      >
        {[
          {
            label: "Monthly estimate",
            value: displayEstimate(monthly),
            detail: `${displayEstimate(monthly * 12)} annualized · next due prices`,
          },
          {
            label: `Due in ${AUTO_COVER_HORIZON_DAYS} days`,
            value: occurrenceAdvice.dueSoonTotal === null ? "Estimate unavailable" : displayEstimate(occurrenceAdvice.dueSoonTotal),
            detail: `${occurrenceAdvice.dueSoonCount} unpaid occurrence${occurrenceAdvice.dueSoonCount === 1 ? "" : "s"}, including overdue`,
          },
          {
            label: "Overdue",
            value: String(overdue.length),
            detail: `${displayEstimate(overdue.reduce((s, b) => s + b.amount, 0))} · unpaid occurrences`,
          },
          {
            label: "Paid this month",
            value: formatMNT(paid),
            detail: "Actual recorded payments",
          },
        ].map((stat) => (
          <div key={stat.label} className={panel}>
            <p className="text-xs text-muted-foreground">{stat.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">
              {stat.value}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">{stat.detail}</p>
          </div>
        ))}
      </section>
      <Tabs defaultValue="bills">
        <TabsList className="grid w-full grid-cols-2 sm:w-auto">
          <TabsTrigger value="bills">Bills · {data.bills.length}</TabsTrigger>
          <TabsTrigger value="history">
            Payment history · {data.payments.length}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="bills" className="space-y-4">
          {!isLoading && <FxWarning status={data.fxStatus} />}
          <div className="flex flex-wrap gap-2">
            {presets.map(({ name, category, icon: Icon, essential }) => (
              <Button
                key={name}
                variant="outline"
                size="sm"
                onClick={() => setEditor(blankBill(name, category, essential))}
              >
                <Icon className="h-3.5 w-3.5" />
                Add {name.toLowerCase()}
              </Button>
            ))}
          </div>
          <section className="space-y-3" aria-label="Recurring bills">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="mr-auto text-lg font-semibold">
                Your recurring bills
              </h2>
              <input
                className={`${field} sm:!w-52`}
                aria-label="Search bills"
                placeholder="Search bills…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className={`${field} !w-auto`}
                aria-label="Filter bills"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="all">All bills</option>
              </select>
            </div>
            {!bills.length ? (
              <div className={`${panel} py-12 text-center`}>
                <CalendarClock className="mx-auto h-9 w-9 text-accent-foreground" />
                <h3 className="mt-4 font-medium">
                  {data.bills.length
                    ? "No matching bills"
                    : "Give your monthly bills a home"}
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                  {data.bills.length
                    ? "Try another search or filter."
                    : "Start with electricity or internet, then add the subscriptions you want to keep an eye on."}
                </p>
              </div>
            ) : (
              bills.map((bill) => {
                const days = daysUntil(bill.nextDue, today);
                const discountPercent = billDiscountPercent(bill);
                const period = servicePeriod(bill);
                const nextCycle = !!fundCycle && bill.nextDue > fundCycle.endDate;
                const heldInFund = isHeldByReservedFund(bill, fundCycle);
                const autoCovered = isBillAutoCovered(bill, today, fundCycle);
                const marked = isBillCovered(bill, today, fundCycle);
                const status = bill.paused
                  ? "Paused"
                  : days < 0
                    ? `${-days}d overdue`
                    : days === 0
                      ? "Due today"
                      : `Due in ${days}d`;
                return (
                  <article
                    key={bill.id}
                    className={`${panel} flex flex-wrap items-center gap-4 ${marked ? "border-emerald-500/40" : ""} ${!bill.paused && days < 0 ? "border-rose-500/40" : ""}`}
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                      <CalendarClock className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-medium">{bill.name}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {bill.category} · {bill.frequency}
                        {bill.essential ? " · Essential" : ""}
                        {bill.autopay ? " · Autopay" : ""}
                      </p>
                      {bill.notes && (
                        <p className="mt-2 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                          {bill.notes}
                        </p>
                      )}
                      {bill.electricityAccountCode && (
                        <p className="mt-2 text-xs text-muted-foreground">{electricityStatus(bill)}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">
                        {bill.currency && bill.currency !== "MNT"
                          ? `${billOriginalAmount(bill)} ${bill.currency} ≈ ${displayEstimate(billAmount(bill))}`
                          : formatMNT(billAmount(bill))}
                      </p>
                      {bill.discount && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {discountPercent > 0
                            ? `${discountPercent}% off · normally ${bill.amount} ${bill.currency ?? "MNT"} · full price from ${bill.discount.endsOn}`
                            : bill.nextDue < bill.discount.startsOn
                              ? `${bill.discount.percent}% off from ${bill.discount.startsOn} until ${bill.discount.endsOn} (exclusive)`
                              : `Discount ended ${bill.discount.endsOn} · original price restored`}
                        </p>
                      )}
                      {!isLoading && (
                        <BillRateChange
                          bill={bill}
                          change={data.fxStatus?.dailyChanges?.find((change) => change.currency === bill.currency)}
                        />
                      )}
                      <p
                        className={`mt-1 text-xs ${!bill.paused && days < 0 ? "text-rose-400" : !bill.paused && days <= AUTO_COVER_HORIZON_DAYS ? "text-amber-400" : "text-muted-foreground"}`}
                      >
                        {status} · {bill.nextDue}
                      </p>
                      {period && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Covers {formatPeriod(period.start, period.end)}
                        </p>
                      )}
                    </div>
                    <div className="flex w-full flex-wrap gap-2 border-t border-border pt-3 sm:w-auto sm:border-0 sm:pt-0">
                      <Button
                        size="sm"
                        variant={marked ? "secondary" : "outline"}
                        disabled={bill.paused || nextCycle || heldInFund || autoCovered}
                        aria-label={`${heldInFund ? "Held in the Reserved Fund" : autoCovered ? "Automatically covered from leftover" : marked ? "Covered from leftover" : "Cover from leftover"}: ${bill.name}, due ${bill.nextDue}, ${marked ? "checked" : "unchecked"}`}
                        aria-pressed={marked}
                        title={bill.paused
                          ? "Resume this bill before marking it for coverage."
                          : nextCycle
                            ? "This bill belongs to the next cycle and cannot be covered from the current cycle."
                            : heldInFund
                            ? "This essential bill is already held in the Reserved Fund, so commitments do not track it again."
                            : autoCovered
                            ? `Bills due within ${AUTO_COVER_HORIZON_DAYS} days are covered automatically.`
                            : undefined}
                        onClick={() => store.set((prev) => ({
                          ...prev,
                          updatedAt: new Date().toISOString(),
                          bills: prev.bills.map((b) => b.id === bill.id ? {
                            ...b,
                            coverFromLeftoverDue: marked ? undefined : b.nextDue,
                          } : b),
                        }))}
                      >
                        {heldInFund
                          ? `Held in Reserved Fund · ${displayEstimate(billAmount(bill))}`
                          : autoCovered
                          ? `Auto-covered · ${displayEstimate(billAmount(bill))}`
                          : marked
                            ? `Covered from leftover · ${displayEstimate(billAmount(bill))}`
                            : "Cover from leftover"}
                      </Button>
                      {!bill.paused && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPayment(bill)}
                        >
                          Mark paid
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit ${bill.name}`}
                        onClick={() => setEditor(bill)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${bill.paused ? "Resume" : "Pause"} ${bill.name}`}
                        onClick={() =>
                          store.set((prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            bills: prev.bills.map((b) =>
                              b.id === bill.id
                                ? { ...b, paused: !b.paused, coverFromLeftoverDue: undefined }
                                : b,
                            ),
                          }))
                        }
                      >
                        {bill.paused ? (
                          <Play className="h-4 w-4" />
                        ) : (
                          <Pause className="h-4 w-4" />
                        )}
                        {bill.paused ? "Resume" : "Pause"}
                      </Button>
                    </div>
                  </article>
                );
              })
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Estimates use your saved amounts; yearly bills are spread over 12
              months. A service period repeats with the bill and shows on
              commitments; held money still follows the due date. Pausing
              excludes a bill from totals and keeps its due date. Autopay is a
              label: confirm each payment after it clears. Recording a payment
              here does not add a Spend transaction.
            </p>
          </section>
        </TabsContent>
        <TabsContent value="history">
          <section className={panel}>
            <h2 className="text-lg font-semibold">Payment history</h2>
            {!data.payments.length ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Recorded payments will appear here, including the actual amount
                paid.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {[...data.payments].reverse().map((p) => {
                  const bill = data.bills.find((b) => b.id === p.billId);
                  const canUndo =
                    bill?.nextDue === p.nextDue &&
                    data.payments
                      .filter((item) => item.billId === p.billId)
                      .at(-1)?.id === p.id;
                  return (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center gap-3 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          Paid {p.paidOn} · cycle due {p.dueDate}
                          {p.periodStart && p.periodEnd
                            ? ` · covers ${formatPeriod(p.periodStart, p.periodEnd)}`
                            : ""}
                        </p>
                      </div>
                      <span className="text-sm tabular-nums">
                        {formatMNT(p.amount)}
                      </span>
                      {canUndo && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Undo payment for ${p.name} due ${p.dueDate}`}
                          onClick={() => {
                            const occurrence = occurrenceId(p.billId, p.dueDate);
                            store.set((prev) => undoPayment(prev, p.id));
                            if (bill?.essential || spendStore.get().expenses.some((expense) => expense.billOccurrenceId === occurrence)) {
                              spendStore.set((prev) => releaseEssentialCharge(prev, occurrence));
                            }
                          }}
                        >
                          Undo
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </TabsContent>
      </Tabs>
      <Dialog
        open={!!editor}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
      >
        <DialogContent>
          <DialogTitle>
            {editor && data.bills.some((b) => b.id === editor.id)
              ? "Edit bill"
              : "Add a recurring bill"}
          </DialogTitle>
          <DialogDescription>
            Use an estimated amount for variable bills, and set the service
            period this payment buys. You can record the actual amount when
            paying.
          </DialogDescription>
          {editor && (
            <BillEditor
              key={editor.id}
              bill={editor}
              isNew={!data.bills.some((b) => b.id === editor.id)}
              otherElectricityCodes={data.bills.filter(b => b.id !== editor.id).flatMap(b => b.electricityAccountCode ? [b.electricityAccountCode] : [])}
              onSave={(bill) => {
                store.set((prev) => ({
                  ...prev,
                  updatedAt: new Date().toISOString(),
                  bills: prev.bills.some((b) => b.id === bill.id)
                    ? prev.bills.map((b) => (b.id === bill.id ? applyBillEdit(editor, bill, b) : b))
                    : [...prev.bills, bill],
                }));
                setEditor(null);
              }}
              onDelete={() => {
                store.set((prev) => ({
                  ...prev,
                  updatedAt: new Date().toISOString(),
                  bills: prev.bills.filter((b) => b.id !== editor.id),
                }));
                setEditor(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!payment}
        onOpenChange={(open) => {
          if (!open) setPayment(null);
        }}
      >
        <DialogContent>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            {payment?.name} · cycle due {payment?.nextDue}.{" "}
            {payment?.essential
              ? "This draws the reserved fund. The charge stays out of your daily spending limit."
              : "This records one cycle. The charge counts toward your spending limit."}
          </DialogDescription>
          {payment && (
            <PaymentRecorder
              key={`${payment.id}-${payment.nextDue}`}
              bill={payment}
              today={today}
              onConfirm={(amount, paidOn, serviceWindow) => {
                const occurrence = occurrenceId(payment.id, payment.nextDue);
                store.set((prev) =>
                  recordPayment(
                    prev,
                    payment.id,
                    amount,
                    paidOn,
                    payment.nextDue,
                    payment.conversion,
                    serviceWindow,
                  ),
                );
                if (payment.essential) {
                  spendStore.set((prev) =>
                    applyEssentialCharge(prev, {
                      billId: payment.id,
                      occurrenceId: occurrence,
                      name: payment.name,
                      amount,
                      date: paidOn,
                    }),
                  );
                }
                setPayment(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
