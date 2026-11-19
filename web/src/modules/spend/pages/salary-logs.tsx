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

const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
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
          {entry ? "Edit estimate" : <><Plus aria-hidden="true" /> Add salary</>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{entry ? "Edit salary estimate" : "Add salary"}</DialogTitle>
          <DialogDescription>The estimate includes 15% tax and a $10 transfer deduction.</DialogDescription>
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
            <Label htmlFor={`${uid}-month`}>Salary month</Label>
            <Input id={`${uid}-month`} type="month" placeholder="YYYY-MM" value={month} onChange={(event) => setMonth(event.target.value)} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${uid}-amount`}>Gross earnings (USD)</Label>
            <Input id={`${uid}-amount`} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </div>
          <div className="rounded-lg bg-muted p-3" aria-live="polite">
            <p className="text-muted-foreground">Estimated take-home</p>
            {estimate && (
              <p className="mt-1 text-lg font-semibold tabular-nums">
                {formatSalaryUsd(estimate.netUsd)}{estimate.netMnt !== null && ` · ${formatSalaryMnt(estimate.netMnt)}`}
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {!incomeRate && rate ? `Using the saved rate from ${rate.date}` : label}
            </p>
          </div>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" disabled={!canSave}>{entry ? "Save estimate" : "Add salary"}</Button>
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
      <DialogTrigger asChild><Button className="text-primary-foreground!" disabled={disabled}>Record pay</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record pay for {formatMonth(entry.month)}</DialogTitle>
          <DialogDescription>Locking makes this entire salary entry permanent. Check the amount credited to your account before confirming.</DialogDescription>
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
            <Label htmlFor={id}>Amount received (MNT)</Label>
            <Input id={id} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </div>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" disabled={!canLock}><LockKeyhole aria-hidden="true" /> Lock salary</Button>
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
              <LockKeyhole className="size-3.5" aria-hidden="true" /> Locked
            </span>
          ) : <span className="text-sm text-muted-foreground">Awaiting pay</span>}
        </div>
        <dl className="grid gap-3 tabular-nums sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Gross earnings</dt>
            <dd className="font-medium">{formatSalaryUsd(entry.grossUsd)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Estimated take-home</dt>
            <dd className="font-medium">{formatSalaryUsd(netUsd)}{netMnt !== null && ` · ${formatSalaryMnt(netMnt)}`}</dd>
            {netMnt === null && <dd className="text-xs text-muted-foreground">MNT rate unavailable</dd>}
          </div>
          <div>
            <dt className="text-muted-foreground">Received</dt>
            <dd className="font-medium">{entry.receipt ? formatSalaryMnt(entry.receipt.amountMnt) : "—"}</dd>
            {difference !== null && (
              <dd className="text-xs text-muted-foreground">
                {difference > 0 ? "+" : difference < 0 ? "−" : ""}{formatSalaryMnt(Math.abs(difference))} vs. estimate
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
          <h1>Salary Logs</h1>
          <p className="v2-page-description">Estimate your take-home pay and record what actually arrives.</p>
        </div>
        <SalaryEstimateDialog disabled={disabled} rateInfo={rateInfo} />
      </header>
      {hasSyncError && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <p role="status">Salary logs couldn’t sync. {storage.error}</p>
          <Button size="sm" variant="outline" onClick={() => void salaryLogStore.refresh()}>Retry sync</Button>
        </div>
      )}
      {entries.length === 0 ? (
        <Card><CardContent className="text-muted-foreground">No salary entries yet.</CardContent></Card>
      ) : (
        <>
          <div className="grid gap-3 min-[380px]:grid-cols-2 xl:grid-cols-4">
            <SalaryStat label="Total received">{formatSalaryMnt(totals.receivedMnt)}</SalaryStat>
            <SalaryStat label="Average per paid month">{totals.averageMnt === null ? "—" : formatSalaryMnt(totals.averageMnt)}</SalaryStat>
            <SalaryStat label="Estimated take-home total">
              {formatSalaryUsd(totals.estimatedUsd)}{totals.estimatedMnt !== null && ` · ${formatSalaryMnt(totals.estimatedMnt)}`}
            </SalaryStat>
            <SalaryStat label="Paid months">
              {totals.months}
              {totals.pending > 0 && <span className="block text-xs font-normal text-muted-foreground">{totals.pending} awaiting pay</span>}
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
