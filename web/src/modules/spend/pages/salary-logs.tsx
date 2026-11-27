import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { LockKeyhole, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { calendarDateInTimeZone } from "@/lib/timezone";
import { estimateSalary, formatSalaryMnt, formatSalaryUsd } from "@/modules/finance/lib/salary";
import { useSalaryRate } from "@/modules/finance/lib/use-salary-rate";
import { salaryLogStore } from "../lib/salary-log-store";
import { isSalaryAmount, isSalaryMonth, salaryLogTotals, type SalaryLog } from "../lib/salary-logs";

const monthFormat = new Intl.DateTimeFormat("mn-MN", { month: "long", year: "numeric", timeZone: "UTC" });
const formatMonth = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));
type RateInfo = ReturnType<typeof useSalaryRate>;

function SalaryEstimateDialog({ entry, disabled, rateInfo }: { entry?: SalaryLog; disabled: boolean; rateInfo: RateInfo }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState("");
  const [amount, setAmount] = useState("");
  const uid = useId();
  const { incomeRate, label } = rateInfo;
  const rate = incomeRate ?? entry?.incomeRate ?? null;
  const grossUsd = Number(amount);
  const estimate = amount.trim() && isSalaryAmount(grossUsd) ? estimateSalary(grossUsd, rate) : null;
  const canSave = !disabled && Boolean(estimate) && isSalaryMonth(month) &&
    (estimate?.netMnt == null || Number.isSafeInteger(estimate.netMnt));

  return (
    <Dialog open={open} onOpenChange={(value) => {
      if (value) {
        setMonth(entry?.month ?? calendarDateInTimeZone().slice(0, 7));
        setAmount(entry ? String(entry.grossUsd) : "");
      }
      setOpen(value);
    }}>
      <DialogTrigger asChild>
        <Button disabled={disabled} variant={entry ? "outline" : "default"} className={entry ? undefined : "text-primary-foreground!"}>
          {entry ? "Бодлогыг засварлах" : <><Plus aria-hidden="true" /> Цалин нэмэх</>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{entry ? "Төлбөрийн тооцоог засварлах" : "Цалин нэмэх"}</DialogTitle>
          <DialogDescription>Уг тооцоонд 15% татвар болон 10 долларын шилжүүлэлтийн хөнгөлөлт багтсан байна.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          const next: SalaryLog = { id: entry?.id ?? crypto.randomUUID(), month, grossUsd, incomeRate: rate, receipt: null };
          salaryLogStore.set((previous) => ({
            entries: entry
              ? previous.entries.map((row) => row.id === entry.id && !row.receipt ? next : row)
              : [...previous.entries, next],
          }));
          setOpen(false);
        }}>
          <div className="grid gap-2">
            <Label htmlFor={`${uid}-month`}>Төлбөрийн сар</Label>
            <Input id={`${uid}-month`} type="month" placeholder="YYYY-MM" value={month} onChange={(event) => setMonth(event.target.value)} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${uid}-amount`}>Ногоон орлого (USD)</Label>
            <Input id={`${uid}-amount`} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </div>
          <div className="rounded-lg bg-muted p-3" aria-live="polite">
            <p className="text-muted-foreground">Гэртээ авчрах тооцоо</p>
            {estimate && (
              <p className="mt-1 text-lg font-semibold tabular-nums">
                {formatSalaryUsd(estimate.netUsd)}{estimate.netMnt !== null && ` · ${formatSalaryMnt(estimate.netMnt)}`}
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {!incomeRate && rate ? `Хадгагдсан түвшинг ашиглаж ${rate.date}` : label}
            </p>
          </div>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Цуцлах</Button></DialogClose>
            <Button type="submit" disabled={!canSave}>{entry ? "Цалингийн тооцоог хадгалах" : "Цалин нэмэх"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SalaryReceiptDialog({ entry, disabled }: { entry: SalaryLog; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const id = useId();
  const amountMnt = Number(amount);
  const canLock = !disabled && amount.trim() !== "" && isSalaryAmount(amountMnt);

  return (
    <Dialog open={open} onOpenChange={(value) => {
      if (value) setAmount("");
      setOpen(value);
    }}>
      <DialogTrigger asChild><Button className="text-primary-foreground!" disabled={disabled}>Рекордын цалин</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Төлбөрийн дээд амжилт {formatMonth(entry.month)}</DialogTitle>
          <DialogDescription>Бүртгэл нь энэ цалингийн бүхэл бүтэн бүртгэлийг байнгын болгодог. Батлахын өмнө таны дансанд олгогдсон мөнгийг шалгаарай.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (!canLock) return;
          const receipt = { amountMnt, lockedAt: new Date().toISOString() };
          salaryLogStore.set((previous) => ({
            entries: previous.entries.map((row) => row.id === entry.id && !row.receipt ? { ...row, receipt } : row),
          }));
          setOpen(false);
        }}>
          <div className="grid gap-2">
            <Label htmlFor={id}>Ажигласан хэмжээ (MNT)</Label>
            <Input id={id} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </div>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Цуцлах</Button></DialogClose>
            <Button type="submit" disabled={!canLock}><LockKeyhole aria-hidden="true" /> Лок цалин</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SalaryLogCard({ entry, disabled, rateInfo }: { entry: SalaryLog; disabled: boolean; rateInfo: RateInfo }) {
  const { netUsd, netMnt } = estimateSalary(entry.grossUsd, entry.incomeRate);
  const difference = entry.receipt && netMnt !== null ? entry.receipt.amountMnt - netMnt : null;
  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{formatMonth(entry.month)}</h2>
          {entry.receipt ? (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <LockKeyhole className="size-3.5" aria-hidden="true" /> Бүртгэгдсэн
            </span>
          ) : <span className="text-sm text-muted-foreground">Төлбөрийг хүлээж байна</span>}
        </div>
        <dl className="grid gap-3 tabular-nums sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Ногоон орлого</dt>
            <dd className="font-medium">{formatSalaryUsd(entry.grossUsd)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Гэртээ авчрах тооцоо</dt>
            <dd className="font-medium">{formatSalaryUsd(netUsd)}{netMnt !== null && ` · ${formatSalaryMnt(netMnt)}`}</dd>
            {netMnt === null && <dd className="text-xs text-muted-foreground">MNT түвшин байхгүй байна</dd>}
          </div>
          <div>
            <dt className="text-muted-foreground">хүлээн авсан</dt>
            <dd className="font-medium">{entry.receipt ? formatSalaryMnt(entry.receipt.amountMnt) : "—"}</dd>
            {difference !== null && (
              <dd className="text-xs text-muted-foreground">
                {difference > 0 ? "+" : difference < 0 ? "−" : ""}{formatSalaryMnt(Math.abs(difference))} тооцооллын эсрэг
              </dd>
            )}
          </div>
        </dl>
        {!entry.receipt && (
          <div className="flex flex-wrap gap-2">
            <SalaryEstimateDialog entry={entry} disabled={disabled} rateInfo={rateInfo} />
            <SalaryReceiptDialog entry={entry} disabled={disabled} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SalaryLogsPage() {
  const { entries } = useSyncExternalStore(salaryLogStore.subscribe, salaryLogStore.get, salaryLogStore.getServer);
  const storage = useSyncExternalStore(salaryLogStore.subscribeStorage, salaryLogStore.getStorage, salaryLogStore.getServerStorage);
  const rateInfo = useSalaryRate();
  const totals = salaryLogTotals(entries);
  const sorted = [...entries].sort((a, b) => b.month.localeCompare(a.month));
  const disabled = storage.status === "conflict";
  const hasSyncError = Boolean(storage.error) && !disabled;

  return (
    <div className="page">
      <header className="page-header flex-wrap gap-3">
        <div>
          <h1>Цалингийн бүртгэл</h1>
          <p className="v2-page-description">Гэртээ авчрах цалингаа тооцоолж, үнэндээ юу ирснийг бичнэ үү.</p>
        </div>
        <SalaryEstimateDialog disabled={disabled} rateInfo={rateInfo} />
      </header>
      {hasSyncError && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <p role="status">Төлбөрийн бүртгэл нийцэж чадаагүй. {storage.error}</p>
          <Button size="sm" variant="outline" onClick={() => void salaryLogStore.refresh()}>Синк дахин хийх</Button>
        </div>
      )}
      {entries.length === 0 ? (
        <Card><CardContent className="text-muted-foreground">Төлбөрийн бичиг байхгүй байна.</CardContent></Card>
      ) : (
        <>
          <div className="grid gap-3 min-[380px]:grid-cols-2 xl:grid-cols-4">
            <SalaryStat label="Нийт хүлээн авсан">{formatSalaryMnt(totals.receivedMnt)}</SalaryStat>
            <SalaryStat label="Сарын төлбөрт дундаж">{totals.averageMnt === null ? "—" : formatSalaryMnt(totals.averageMnt)}</SalaryStat>
            <SalaryStat label="Гэртээ авч явах тооцоолол">
              {formatSalaryUsd(totals.estimatedUsd)}{totals.estimatedMnt !== null && ` · ${formatSalaryMnt(totals.estimatedMnt)}`}
            </SalaryStat>
            <SalaryStat label="Төлбөртэй саруунууд">
              {totals.months}
              {totals.pending > 0 && <span className="block text-xs font-normal text-muted-foreground">{totals.pending} цалин хүлээж байна</span>}
            </SalaryStat>
          </div>
          <div className="grid gap-3">
            {sorted.map((entry) => <SalaryLogCard key={entry.id} entry={entry} disabled={disabled} rateInfo={rateInfo} />)}
          </div>
        </>
      )}
    </div>
  );
}

function SalaryStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card>
      <CardContent>
        <dl>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{children}</dd>
        </dl>
      </CardContent>
    </Card>
  );
}
