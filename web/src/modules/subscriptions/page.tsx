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
import { billCategoryLabels, billFrequencyLabels, type Bill, type Category } from "./lib/types";
import { electricityStatus } from "./lib/electricity";
import { applyBillEdit } from "./lib/edit";
import { billDiscountPercent, billOriginalAmount } from "./lib/discount";
import { formatRefillTime, hourlyRefill } from "./lib/hourly";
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
  const displayEstimate = (value: number) => isLoading ? "Тооллого…" : estimateLabel(value);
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
        `${b.name} ${billCategoryLabels[b.category]} ${b.category}`.toLowerCase().includes(search.toLowerCase()),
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
          <p className="life-eyebrow">Санах зүйл бага байна</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Төлбөр, захиалга
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Юу ирснийг мэдэж байгаарай. Юу төлсөн бэ гэдгийг хянаарай.
          </p>
        </div>
        <Button onClick={() => setEditor(blankBill())}>
          <Plus className="h-4 w-4" />
          Төлбөр нэмэх
        </Button>
      </header>
      <p className="text-xs text-muted-foreground" role="status">
        {storage.status === "synced"
          ? "Үүлд хадгалагдсан өөрчлөлтүүд"
          : storage.status === "syncing"
            ? "Хувьсгалуудыг хадгалах…"
            : storage.status === "loading" || storage.status === "boot"
              ? "Төлбөр тавих…"
              : storage.status === "conflict"
                ? "Синхронизацсан диалогт хадгалах хуулбарыг сонгоно уу."
                : "Энэ төхөөрөмж дээр хадгалагдсан · синхронизац нь хүлээгдэж байна"}
        {storage.error ? ` · ${storage.error}` : ""}
      </p>
      {isLoading && <p className="text-xs text-muted-foreground" role="status">Төлбөрийн тооцоо…</p>}
      <section className={panel} aria-label="Нөөцөлсөн сан ба бусад төлбөрийн тойм">
        <p className="life-eyebrow">Нөөцөлсөн сан</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div><p className="text-xs text-muted-foreground">Нөөцлөх шаардлагатай дүн</p><p className="mt-1 font-semibold">{coverage?.reservedFund.required == null ? "—" : formatMNT(coverage.reservedFund.required)}</p></div>
          <div><p className="text-xs text-muted-foreground">Энэ мөчлөгт сангаас татсан дүн</p><p className="mt-1 font-semibold">{coverage?.reservedFund.drawn == null ? "—" : formatMNT(coverage.reservedFund.drawn)}</p></div>
          <div><p className="text-xs text-muted-foreground">Дутуу дүн</p><p className="mt-1 font-semibold">{coverage?.reservedFund.shortfall == null ? "—" : formatMNT(coverage.reservedFund.shortfall)}</p></div>
          <div><p className="text-xs text-muted-foreground">Тооцоонд орсон бусад төлбөр</p><p className="mt-1 font-semibold">{coverage?.markedTotal == null ? "—" : formatMNT(coverage.markedTotal)}</p></div>
          <div><p className="text-xs text-muted-foreground">Төлбөрүүдийг хасвал зарцуулж болох дүн</p><p className="mt-1 font-semibold">{coverage?.spendableAfterBills == null ? "—" : formatMNT(coverage.spendableAfterBills)}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {coverage?.reservedFund.status === "no_cycle"
            ? "Зайлшгүй төлбөрийн мөнгийг үлдэгдлээс нөөцлөхийн тулд Зарлага хэсэгт төсвийн мөчлөг эхлүүлнэ үү."
            : coverage?.reservedFund.status === "incomplete"
              ? "Зарим зайлшгүй төлбөрийн төгрөгөөр тооцсон дүн тодорхойгүй тул сангийн тооцоо дутуу байна."
              : coverage?.reservedFund.cycleStart && coverage.reservedFund.cycleEnd
                ? `${coverage.reservedFund.cycleEnd} хүртэлх ${coverage.reservedFund.occurrenceCount} зайлшгүй төлбөр Нөөцөлсөн сангийн тооцоонд багтсан.`
                : "Одоогийн төсвийн мөчлөгийг ачаалж байна…"}
        </p>
      </section>
      <section
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Биллийн ерөнхий мэдээлэл"
      >
        {[
          {
            label: "Сарын тооцоо",
            value: displayEstimate(monthly),
            detail: `${displayEstimate(monthly * 12)} / жил · сар, жилийн хуваарьтай төлбөр`,
          },
          {
            label: `Ирэх хугацаа ${AUTO_COVER_HORIZON_DAYS} days`,
            value: occurrenceAdvice.dueSoonTotal === null ? "Estimate unavailable" : displayEstimate(occurrenceAdvice.dueSoonTotal),
            detail: `${occurrenceAdvice.dueSoonCount} төлбөргүй тохиолдол${occurrenceAdvice.dueSoonCount === 1 ? "" : "s"}, үдэх хугацааг багтаасан`,
          },
          {
            label: "Хугацаа хэтэрсэн",
            value: String(overdue.length),
            detail: `${displayEstimate(overdue.reduce((s, b) => s + b.amount, 0))} · төлбөргүй тохиолдлууд`,
          },
          {
            label: "Энэ сард төлсөн",
            value: formatMNT(paid),
            detail: "Бодит бүртгэлтэй төлбөрүүд",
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
          <TabsTrigger value="bills">Санамж бичиг · {data.bills.length}</TabsTrigger>
          <TabsTrigger value="history">
            Төлбөрийн түүх · {data.payments.length}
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
                Нэмэх {name.toLowerCase()}
              </Button>
            ))}
          </div>
          <section className="space-y-3" aria-label="Давтагдах төлбөрүүд">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="mr-auto text-lg font-semibold">
                Таны давтагдашгүй төлбөрүүд
              </h2>
              <input
                className={`${field} sm:!w-52`}
                aria-label="Нэхэмжлэлийг хайх"
                placeholder="Худалдан авалт хайх…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className={`${field} !w-auto`}
                aria-label="Шилгээний төлбөр"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="active">Үйл ажиллагааны</option>
                <option value="paused">Түр зогссон</option>
                <option value="all">Бүх төлбөр</option>
              </select>
            </div>
            {!bills.length ? (
              <div className={`${panel} py-12 text-center`}>
                <CalendarClock className="mx-auto h-9 w-9 text-accent-foreground" />
                <h3 className="mt-4 font-medium">
                  {data.bills.length
                    ? "Үүнтэй нийцсэн төлбөр байхгүй"
                    : "Сарын төлбөрөө гэр болгоорой"}
                </h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                  {data.bills.length
                    ? "Өөр хайлт эсвэл филтрийг туршаарай."
                    : "Цахилгаан эсвэл интернетээр эхлээд, дараа нь хянахыг хүссэн захиалгыг нэмнэ үү."}
                </p>
              </div>
            ) : (
              bills.map((bill) => {
                const days = daysUntil(bill.nextDue, today);
                const hourly = bill.frequency === "hourly";
                const forecast = hourly && bill.hourlyCredit ? hourlyRefill(bill.hourlyCredit) : null;
                const late = !hourly && !bill.paused && days < 0;
                const discountPercent = billDiscountPercent(bill);
                const period = servicePeriod(bill);
                const nextCycle = !!fundCycle && bill.nextDue > fundCycle.endDate;
                const heldInFund = isHeldByReservedFund(bill, fundCycle, today);
                const autoCovered = isBillAutoCovered(bill, today, fundCycle);
                const marked = isBillCovered(bill, today, fundCycle);
                const status = bill.paused
                  ? "Түр зогссон"
                  : days < 0
                    ? `${-days}г хугацаа хэтэрсэн`
                    : days === 0
                      ? "Өнөөдөр төлнө"
                      : `Ирэх хугацаа ${days}d`;
                return (
                  <article
                    key={bill.id}
                    className={`${panel} flex flex-wrap items-center gap-4 ${marked ? "border-emerald-500/40" : ""} ${late ? "border-rose-500/40" : ""}`}
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                      <CalendarClock className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-medium">{bill.name}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {billCategoryLabels[bill.category]} · {billFrequencyLabels[bill.frequency]}
                        {bill.essential && !hourly ? " · Зайлшгүй төлбөр" : ""}
                        {bill.autopay ? " · Авто төлбөр" : ""}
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
                            ? `${discountPercent}% хямд · ердийн байдлаар ${bill.amount} ${bill.currency ?? "MNT"} · бүрэн үнэ ${bill.discount.endsOn}`
                            : bill.nextDue < bill.discount.startsOn
                              ? `${bill.discount.percent}%-ийн хямрал ${bill.discount.startsOn} хүртэл ${bill.discount.endsOn} (ангай)`
                              : `Хямрал дууссан ${bill.discount.endsOn} · анхны үнийг сэргээсэн`}
                        </p>
                      )}
                      {!isLoading && (
                        <BillRateChange
                          bill={bill}
                          change={data.fxStatus?.dailyChanges?.find((change) => change.currency === bill.currency)}
                        />
                      )}
                      {forecast ? <div className="mt-1 space-y-1 text-xs text-muted-foreground">
                        <p>{bill.paused ? "Түр зогссон" : "Дараагийн нөхөлтийн тооцоо"} · <time dateTime={forecast.dueAt}>{formatRefillTime(forecast.dueAt)}</time></p>
                        {!bill.paused && days < 0 && <p>Үйлчилгээний үлдэгдлээ шинэчилнэ үү.</p>}
                      </div> : <p className={`mt-1 text-xs ${late ? "text-rose-400" : !bill.paused && days <= AUTO_COVER_HORIZON_DAYS ? "text-amber-400" : "text-muted-foreground"}`}>
                        {status} · {bill.nextDue}
                      </p>}
                      {period && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Хүрэлцэнэ {formatPeriod(period.start, period.end)}
                        </p>
                      )}
                    </div>
                    <div className="flex w-full flex-wrap gap-2 border-t border-border pt-3 sm:w-auto sm:border-0 sm:pt-0">
                      {hourly && <Button
                        size="sm"
                        variant={bill.essential ? "secondary" : "outline"}
                        aria-pressed={bill.essential === true}
                        aria-label={`Зайлшгүй төлбөр · ${bill.name}`}
                        onClick={() => store.set((prev) => ({
                          ...prev,
                          updatedAt: new Date().toISOString(),
                          bills: prev.bills.map((b) => b.id === bill.id && b.frequency === "hourly"
                            ? { ...b, essential: !b.essential }
                            : b),
                        }))}
                      >
                        Зайлшгүй төлбөр
                      </Button>}
                      {!hourly && <Button
                        size="sm"
                        variant={marked ? "secondary" : "outline"}
                        disabled={bill.paused || nextCycle || heldInFund || autoCovered}
                        aria-label={`${heldInFund ? "Нөөцөлсөн санд багтсан" : autoCovered ? "Үлдсэнээс автоматаар бүрдэнэ" : marked ? "Үлдсэн зүйлээс бүрдсэн" : "Үлдсэнээс бүрхүүл"}: ${bill.name}, төлөх огноо ${bill.nextDue}, ${marked ? "тэмдэглэсэн" : "тэмдэглээгүй"}`}
                        aria-pressed={marked}
                        title={bill.paused
                          ? "Энэ төслийг хамрахын тулд тэмдэглэхээс өмнө үргэлжлүүлээрэй."
                          : nextCycle
                            ? "Энэ хуулийн төсөл нь дараагийн циклд хамаарах бөгөөд одоогийн циклээс хамрагдах боломжгүй юм."
                            : heldInFund
                            ? "Энэ зайлшгүй төлбөр Нөөцөлсөн санд багтсан тул бусад төлбөрийн дүнд дахин тооцохгүй."
                            : autoCovered
                            ? `Урьдчилсан төлбөрүүд ${AUTO_COVER_HORIZON_DAYS} өдрүүдийг автоматаар хамруулна.`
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
                          ? `Нөөцөлсөн санд багтсан · ${displayEstimate(billAmount(bill))}`
                          : autoCovered
                          ? `Автоматаар бүрхсэн · ${displayEstimate(billAmount(bill))}`
                          : marked
                            ? `Үлдсэнээс бүрдсэн · ${displayEstimate(billAmount(bill))}`
                            : "Үлдсэнээс бүрхүүл"}
                      </Button>}
                      {!bill.paused && !hourly && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPayment(bill)}
                        >
                          Төлсөн гэж тэмдэглэх
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Засах ${bill.name}`}
                        onClick={() => setEditor(bill)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${bill.paused ? "Дахин эхлүүлэх" : "Зуух"} ${bill.name}`}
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
                        {bill.paused ? "Дахин эхлүүлэх" : "Зуух"}
                      </Button>
                    </div>
                  </article>
                );
              })
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Тооллого нь таны хэмнэсэн мөнгийг ашигладаг; жилийн төлбөрийг 12 сарын хугацаанд хуваадаг. Үйлчилгээний хугацаа нь төлбөрийн дагуу давтагдаж, үүрэг даалгавруудад харагддаг; хадгалагдаж буй мөнгө нь төлбөрийн хугацааг дагаж мөрдөж байна. Тоглолтыг зогсоох нь төлбөрийг нийтээс хасаж, төлбөрийн хугацааг нь хадгалдаг. Авто төлбөр бол тэмдэглэгээ: төлбөр бүртгэл дуусаад баталгаажуулна. Энд төлбөр бүртгэх нь зарцуулах гүйлгээг нэмэхгүй.
            </p>
          </section>
        </TabsContent>
        <TabsContent value="history">
          <section className={panel}>
            <h2 className="text-lg font-semibold">Төлөлтийн түүх</h2>
            {!data.payments.length ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Бичлэгдсэн төлбөрүүд энд гарч ирнэ, үүнд төлсөн бодит хэмжээ багтсан болно.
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
                          Төлсөн {p.paidOn} · дундуур {p.dueDate}
                          {p.periodStart && p.periodEnd
                            ? ` · бүрэлдэхүүн ${formatPeriod(p.periodStart, p.periodEnd)}`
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
                          aria-label={`Төлбөрийг буцаах ${p.name} хүлээсэн ${p.dueDate}`}
                          onClick={() => {
                            const occurrence = occurrenceId(p.billId, p.dueDate);
                            store.set((prev) => undoPayment(prev, p.id));
                            if (bill?.essential || spendStore.get().expenses.some((expense) => expense.billOccurrenceId === occurrence)) {
                              spendStore.set((prev) => releaseEssentialCharge(prev, occurrence));
                            }
                          }}
                        >
                          Асууруулах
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
              ? "Төлбөр засах"
              : "Дахин давтагдах төлбөр нэмэх"}
          </DialogTitle>
          <DialogDescription>
            Өөрчлөгдөх төлбөрүүдэд тооцоолсон хэмжээг ашиглаж, энэ төлбөрийн худалдан авалтын үйлчилгээний хугацааг тогтооно. Та төлбөр хийхдээ бодит хэмжээг тэмдэглэж болно.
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
          <DialogTitle>Төлбөр тооцоо</DialogTitle>
          <DialogDescription>
            {payment?.name} · төлөх огноо {payment?.nextDue}.{" "}
            {payment?.essential
              ? "Төлбөрийн дүнг Нөөцөлсөн сангаас татна. Энэ дүнг өдрийн зарлагын хязгаарт тооцохгүй."
              : "Нэг мөчлөгийн төлөлт бүртгэнэ. Төлсөн дүн зарлагын хязгаарт орно."}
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
