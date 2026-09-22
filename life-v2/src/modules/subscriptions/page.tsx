import { currencies } from "@/lib/fx/types";
import { useEstimates } from "./lib/use-estimates";
import { FxWarning } from "./fx-warning";
import { billAmount, estimateLabel } from "./lib/calc";
import {
  AUTO_COVER_HORIZON_DAYS,
  isBillAutoCovered,
  isBillCovered,
} from "./lib/advice";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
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
import { categories, validDate, type Bill, type Category } from "./lib/types";
import {
  daysUntil,
  monthlyCost,
  recordPayment,
  todayKey,
  undoPayment,
} from "./lib/calc";

const field =
  "w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-violet-500";
const panel = "rounded-[20px] border border-violet-500/20 bg-zinc-900/50 p-5";
const presets = [
  { name: "Electricity", category: "Utilities", icon: Zap },
  { name: "Internet", category: "Internet & phone", icon: Wifi },
  { name: "Streaming", category: "Entertainment", icon: Tv },
] as const;
function blankBill(name = "", category: Category = "Utilities"): Bill {
  const today = todayKey();
  return {
    id: crypto.randomUUID(),
    name,
    category,
    amount: 0,
    frequency: "monthly",
    nextDue: today,
    anchorDay: Number(today.slice(8)),
    paused: false,
    autopay: false,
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
  const overdue = active.filter((b) => b.nextDue < today);
  const soon = active.filter(
    (b) => daysUntil(b.nextDue, today) >= 0 &&
      daysUntil(b.nextDue, today) <= AUTO_COVER_HORIZON_DAYS,
  );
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
        Number(isBillCovered(b, today)) - Number(isBillCovered(a, today)) ||
        a.nextDue.localeCompare(b.nextDue),
    );
  const spendView = spendData ? buildSpendView(spendData, new Date(), data) : null;
  const coverage = spendView?.billAdvice;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name")).trim();
    const amount = Number(values.get("amount"));
    const nextDue = String(values.get("nextDue"));
    if (!name || !Number.isFinite(amount) || amount < 0 || !validDate(nextDue))
      return;
    const bill: Bill = {
      ...editor,
      name,
      amount,
      currency: String(values.get("currency")),
      conversion: undefined,
      nextDue,
      anchorDay:
        nextDue === editor.nextDue
          ? editor.anchorDay
          : Number(nextDue.slice(8)),
      category: String(values.get("category")) as Category,
      frequency: String(values.get("frequency")) as Bill["frequency"],
      autopay: values.get("autopay") === "on",
      notes: String(values.get("notes")).trim(),
      coverFromLeftoverDue:
        nextDue === editor.nextDue ? editor.coverFromLeftoverDue : undefined,
    };
    store.set((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      bills: prev.bills.some((b) => b.id === bill.id)
        ? prev.bills.map((b) => (b.id === bill.id ? bill : b))
        : [...prev.bills, bill],
    }));
    setEditor(null);
  }
  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <div>
          <p className="life-eyebrow">A little less to remember</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Bills & subscriptions
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Know what’s coming. Keep track of what’s paid.
          </p>
        </div>
        <Button onClick={() => setEditor(blankBill())}>
          <Plus className="h-4 w-4" />
          Add bill
        </Button>
      </header>
      <p className="text-xs text-zinc-500" role="status">
        {storage.status === "synced"
          ? "Changes saved to cloud"
          : storage.status === "syncing"
            ? "Saving changes…"
            : storage.status === "loading" || storage.status === "boot"
              ? "Loading bills…"
              : storage.status === "conflict"
                ? "Choose which copy to keep in the sync dialog."
                : "Saved on this device · cloud sync unavailable"}
        {storage.error ? ` · ${storage.error}` : ""}
      </p>
      {isLoading && <p className="text-xs text-zinc-500" role="status">Loading bill estimates…</p>}
      <section className={panel} aria-label="Marked bill coverage summary">
        <p className="life-eyebrow">Marked for coverage</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <div><p className="text-xs text-zinc-500">Marked</p><p className="mt-1 font-semibold">{coverage?.markedCount ?? 0}</p></div>
          <div><p className="text-xs text-zinc-500">Marked total</p><p className="mt-1 font-semibold">{coverage?.markedTotal == null ? "—" : formatMNT(coverage.markedTotal)}</p></div>
          <div><p className="text-xs text-zinc-500">Current leftover</p><p className="mt-1 font-semibold">{coverage?.rawLeftover == null ? "—" : formatMNT(coverage.rawLeftover)}</p></div>
          <div><p className="text-xs text-zinc-500">Spendable after marked bills</p><p className="mt-1 font-semibold">{coverage?.spendableAfterBills == null ? "—" : formatMNT(coverage.spendableAfterBills)}</p></div>
        </div>
      </section>
      <section
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Bill overview"
      >
        {[
          {
            label: "Monthly estimate",
            value: displayEstimate(monthly),
            detail: `${displayEstimate(monthly * 12)} / year · active bills`,
          },
          {
            label: `Due in ${AUTO_COVER_HORIZON_DAYS} days`,
            value: displayEstimate(soon.reduce((s, b) => s + billAmount(b), 0)),
            detail: `${soon.length} upcoming payment${soon.length === 1 ? "" : "s"}`,
          },
          {
            label: "Overdue",
            value: String(overdue.length),
            detail: `${displayEstimate(overdue.reduce((s, b) => s + billAmount(b), 0))} · oldest unpaid cycles`,
          },
          {
            label: "Paid this month",
            value: formatMNT(paid),
            detail: "Actual recorded payments",
          },
        ].map((stat) => (
          <div key={stat.label} className={panel}>
            <p className="text-xs text-zinc-400">{stat.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">
              {stat.value}
            </p>
            <p className="mt-2 text-xs text-zinc-500">{stat.detail}</p>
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
            {presets.map(({ name, category, icon: Icon }) => (
              <Button
                key={name}
                variant="outline"
                size="sm"
                onClick={() => setEditor(blankBill(name, category))}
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
                <CalendarClock className="mx-auto h-9 w-9 text-violet-400" />
                <h3 className="mt-4 font-medium">
                  {data.bills.length
                    ? "No matching bills"
                    : "Give your monthly bills a home"}
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
                  {data.bills.length
                    ? "Try another search or filter."
                    : "Start with electricity or internet, then add the subscriptions you want to keep an eye on."}
                </p>
              </div>
            ) : (
              bills.map((bill) => {
                const days = daysUntil(bill.nextDue, today);
                const autoCovered = isBillAutoCovered(bill, today);
                const marked = isBillCovered(bill, today);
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
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300">
                      <CalendarClock className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-medium">{bill.name}</h3>
                      <p className="mt-1 text-xs text-zinc-500">
                        {bill.category} · {bill.frequency}
                        {bill.autopay ? " · Autopay" : ""}
                      </p>
                      {bill.notes && (
                        <p className="mt-2 whitespace-pre-wrap break-words text-xs text-zinc-400">
                          {bill.notes}
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">
                        {bill.currency && bill.currency !== "MNT"
                          ? `${bill.amount} ${bill.currency} ≈ ${displayEstimate(billAmount(bill))}`
                          : formatMNT(bill.amount)}
                      </p>
                      <p
                        className={`mt-1 text-xs ${!bill.paused && days < 0 ? "text-rose-400" : !bill.paused && days <= AUTO_COVER_HORIZON_DAYS ? "text-amber-400" : "text-zinc-400"}`}
                      >
                        {status} · {bill.nextDue}
                      </p>
                    </div>
                    <div className="flex w-full flex-wrap gap-2 border-t border-zinc-800 pt-3 sm:w-auto sm:border-0 sm:pt-0">
                      <Button
                        size="sm"
                        variant={marked ? "soft" : "outline"}
                        disabled={bill.paused || autoCovered}
                        aria-label={`${autoCovered ? "Automatically covered from leftover" : marked ? "Covered from leftover" : "Cover from leftover"}: ${bill.name}, due ${bill.nextDue}, ${marked ? "checked" : "unchecked"}`}
                        aria-pressed={marked}
                        title={bill.paused
                          ? "Resume this bill before marking it for coverage."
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
                        {autoCovered
                          ? `Auto-covered · ${displayEstimate(billAmount(bill))}`
                          : marked
                            ? `Covered from leftover · ${displayEstimate(billAmount(bill))}`
                            : "Cover from leftover"}
                      </Button>
                      {!bill.paused && (
                        <Button
                          size="sm"
                          variant="soft"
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
            <p className="text-xs leading-relaxed text-zinc-500">
              Estimates use your saved amounts; yearly bills are spread over 12
              months. Pausing excludes a bill from totals and keeps its due
              date. Autopay is a label: confirm each payment after it clears.
              Recording a payment here does not add a Spend transaction.
            </p>
          </section>
        </TabsContent>
        <TabsContent value="history">
          <section className={panel}>
            <h2 className="text-lg font-semibold">Payment history</h2>
            {!data.payments.length ? (
              <p className="mt-3 text-sm text-zinc-500">
                Recorded payments will appear here, including the actual amount
                paid.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-zinc-800">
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
                        <p className="text-xs text-zinc-500">
                          Paid {p.paidOn} · cycle due {p.dueDate}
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
                          onClick={() =>
                            store.set((prev) => undoPayment(prev, p.id))
                          }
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
            Use an estimated amount for variable bills. You can record the
            actual amount when paying.
          </DialogDescription>
          {editor && (
            <form key={editor.id} onSubmit={save} className="space-y-4">
              <label className="block space-y-1 text-sm">
                <span>Name</span>
                <input
                  autoFocus
                  className={field}
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={editor.name}
                  placeholder="e.g. Electricity"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Currency · estimates in MNT</span>
                <select
                  name="currency"
                  className={field}
                  defaultValue={editor.currency ?? "MNT"}
                >
                  {currencies.map((currency) => (
                    <option key={currency}>{currency}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-sm">
                  <span>Original amount</span>
                  <input
                    className={field}
                    name="amount"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    defaultValue={editor.amount || ""}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span>Repeats</span>
                  <select
                    className={field}
                    name="frequency"
                    defaultValue={editor.frequency}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1 text-sm">
                <span>Next unpaid due date</span>
                <input
                  className={field}
                  name="nextDue"
                  type="date"
                  required
                  min="1900-01-01"
                  max="9998-12-31"
                  defaultValue={editor.nextDue}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Category</span>
                <select
                  className={field}
                  name="category"
                  defaultValue={editor.category}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="autopay"
                  defaultChecked={editor.autopay}
                />
                Autopay is set up with the provider
              </label>
              <label className="block space-y-1 text-sm">
                <span>Notes (optional)</span>
                <textarea
                  className={field}
                  name="notes"
                  maxLength={1000}
                  defaultValue={editor.notes}
                  placeholder="Account reference or payment instructions"
                />
              </label>
              <div className="flex justify-between gap-2">
                {data.bills.some((b) => b.id === editor.id) && (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete ${editor.name}? Payment history will be kept${editor.coverFromLeftoverDue === editor.nextDue ? " and its leftover reservation will be released" : ""}.`,
                        )
                      ) {
                        store.set((prev) => ({
                          ...prev,
                          updatedAt: new Date().toISOString(),
                          bills: prev.bills.filter((b) => b.id !== editor.id),
                        }));
                        setEditor(null);
                      }
                    }}
                  >
                    Delete bill
                  </Button>
                )}
                <Button type="submit" className="ml-auto">
                  Save bill
                </Button>
              </div>
            </form>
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
            {payment?.name} · cycle due {payment?.nextDue}. This records one
            cycle, advances the due date, and releases this occurrence’s
            leftover reservation. It does not create a Spend transaction.
          </DialogDescription>
          {payment && (
            <form
              key={`${payment.id}-${payment.nextDue}`}
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                const amount = Number(values.get("amount"));
                const paidOn = String(values.get("paidOn"));
                if (
                  !Number.isFinite(amount) ||
                  amount < 0 ||
                  !validDate(paidOn) ||
                  paidOn > today
                )
                  return;
                store.set((prev) =>
                  recordPayment(
                    prev,
                    payment.id,
                    amount,
                    paidOn,
                    payment.nextDue,
                    payment.conversion,
                  ),
                );
                setPayment(null);
              }}
            >
              <label className="block space-y-1 text-sm">
                <span>Actual amount (₮)</span>
                <input
                  className={field}
                  name="amount"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  defaultValue={
                    Number.isFinite(billAmount(payment))
                      ? billAmount(payment)
                      : ""
                  }
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Paid on</span>
                <input
                  className={field}
                  name="paidOn"
                  type="date"
                  min="1900-01-01"
                  max={today}
                  required
                  defaultValue={today}
                />
              </label>
              <Button type="submit" className="w-full">
                Confirm payment
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
