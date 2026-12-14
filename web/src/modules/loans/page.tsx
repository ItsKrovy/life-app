import { Plus, Sparkles } from "lucide-react";
import { useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { calendarDateInTimeZone, nowInTimeZone } from "@/lib/timezone";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { survivalWithBillHold } from "@/modules/spend/lib/bill-hold";
import { formatMoney } from "@/modules/spend/lib/format";
import {
  activeLoans, loanCycle, loanLabel, loanPaidAmount, loanReminderDays, loanReminderDue, loanRemaining, sortByDueDate, summarizeLoans,
} from "@/modules/spend/lib/loans";
import { pendingPauseSavings } from "@/modules/spend/lib/pause-savings";
import type { Loan } from "@/modules/spend/types";
import { loanStatus } from "./overview";
import { useFinanceAction } from "./use-finance-action";

type Editor = { action: "add" } | { action: "edit" | "pay" | "delete"; loan: Loan };

export function LoansPage() {
  return <ModuleDataBoundary module="spend"><LoanWorkspace /></ModuleDataBoundary>;
}

function LoanWorkspace() {
  const { data } = useAppData();
  const bills = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [advice, setAdvice] = useState<{ basis: string; text: string } | null>(null);
  const ai = useFinanceAction();
  const now = nowInTimeZone();
  const currency = data.settings.currency;
  const overdueOrOpen = sortByDueDate(activeLoans(data.loans));
  const settled = data.loans.filter(loan => loanRemaining(loan) === 0).sort((a, b) => (b.paidAt ?? b.dueDate).localeCompare(a.paidAt ?? a.dueDate));
  const cycle = loanCycle(survivalWithBillHold(data, now, bills), pendingPauseSavings(data)?.amount ?? 0);
  const totals = summarizeLoans(data.loans, now, cycle);
  const basis = JSON.stringify([calendarDateInTimeZone(), currency, overdueOrOpen, cycle]);
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });

  return <section aria-labelledby="loans-title" className="mx-auto grid max-w-5xl gap-6 px-4 py-5 sm:px-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 id="loans-title" className="text-3xl font-semibold tracking-tight">Зээл</h1>
      <Button onClick={() => setEditor({ action: "add" })}><Plus /> Зээл нэмэх</Button>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      {[
        ["Зээлийн үлдэгдэл", money(totals.outstanding), `${overdueOrOpen.length} идэвхтэй зээл`],
        ["Ойрын төлөлт", money(totals.dueSoonAmount), `Хугацаа хэтэрсэн ${totals.overdueCount} · 7 хоногт төлөх ${totals.dueSoonCount - totals.overdueCount}`],
        ["Нийт төлсөн", money(totals.paid), `${settled.length} зээл хаагдсан`],
      ].map(([label, value, note]) => <div key={label} className="grid gap-1 rounded-xl border bg-card p-4 text-card-foreground">
        <span className="text-sm text-muted-foreground">{label}</span>
        <strong className="text-2xl tabular-nums">{value}</strong>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>)}
    </div>
    {totals.remainingAfterLoans !== null && overdueOrOpen.length > 0 && <p className="rounded-lg bg-muted px-4 py-3 text-sm">
      {totals.remainingAfterLoans < 0 ? `Зээлийн төлөлтөд энэ мөчлөгт ${money(-totals.remainingAfterLoans)} дутна.`
        : `Энэ мөчлөгийн зээлд ${money(totals.cycleDue ?? 0)} нөөцөлсний дараа ${money(totals.remainingAfterLoans)} үлдэнэ.`}
    </p>}
    {overdueOrOpen.length > 0 && <section className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Төлөх төлөвлөгөө</h2>
        <Button variant="outline" disabled={ai.pending} onClick={async () => {
          const result = await ai.submit({ action: "suggest-loans" });
          if (result?.recommendation) setAdvice({ basis, text: result.recommendation });
        }}><Sparkles /> {ai.pending ? "Боловсруулж байна…" : "AI зөвлөмж"}</Button>
      </div>
      {ai.error && <p role="alert" className="text-sm text-destructive">{ai.error}</p>}
      {advice?.basis === basis && <p aria-live="polite" className="whitespace-pre-wrap break-words text-sm">{advice.text}</p>}
    </section>}
    <Tabs defaultValue="open">
      <TabsList aria-label="Зээлийн төлөв">
        <TabsTrigger value="open">Төлөх ({overdueOrOpen.length})</TabsTrigger>
        <TabsTrigger value="settled">Төлж дууссан ({settled.length})</TabsTrigger>
      </TabsList>
      <TabsContent value="open" className="grid gap-3 pt-3">
        {overdueOrOpen.length === 0 && <p className="py-4 text-sm text-muted-foreground">Төлөх үлдэгдэлтэй зээл алга.</p>}
        {overdueOrOpen.map((loan, index) => <LoanCard key={loan.id} loan={loan} index={advice?.basis === basis ? index + 1 : undefined}
          now={now} money={money} onEdit={setEditor} />)}
      </TabsContent>
      <TabsContent value="settled" className="grid gap-3 pt-3">
        {settled.length === 0 && <p className="py-4 text-sm text-muted-foreground">Төлж дууссан зээл алга.</p>}
        {settled.map(loan => <LoanCard key={loan.id} loan={loan} now={now} money={money} onEdit={setEditor} />)}
      </TabsContent>
    </Tabs>
    {editor && <LoanEditor editor={editor} currency={currency} onClose={() => setEditor(null)} />}
  </section>;
}

function LoanCard({ loan, index, now, money, onEdit }: {
  loan: Loan; index?: number; now: Date; money: (amount: number) => string; onEdit: (editor: Editor) => void;
}) {
  const remaining = loanRemaining(loan);
  const paid = loanPaidAmount(loan);
  const reminder = loanReminderDays(loan);
  return <article className="grid gap-3 rounded-xl border bg-card p-4 text-card-foreground">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="break-words text-lg font-semibold">{index ? `${index}. ` : ""}{loanLabel(loan)}</h2>
        <p className="text-sm text-muted-foreground">Төлөх хугацаа {loan.dueDate}{remaining > 0 && reminder !== null ? ` · ${reminder} хоногийн өмнө сануулна` : ""}</p>
      </div>
      <div>
        <p className="text-lg font-semibold tabular-nums">{money(remaining)}</p>
        <p className={loanReminderDue(loan, now) ? "text-sm font-semibold text-destructive" : "text-sm text-muted-foreground"}>
          {remaining > 0 ? loanStatus(loan, now) : "Төлж дууссан"}
        </p>
      </div>
    </div>
    <div className="grid gap-1.5">
      <progress aria-label="Зээлийн төлөлт" max={loan.amount} value={Math.min(loan.amount, paid)} className="h-2 w-full accent-primary" />
      <span className="text-xs text-muted-foreground">{money(paid)} төлсөн · Нийт {money(loan.amount)}</span>
    </div>
    {remaining > 0 && <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={() => onEdit({ action: "pay", loan })}>Төлөлт бүртгэх</Button>
      <Button size="sm" variant="outline" onClick={() => onEdit({ action: "edit", loan })}>Засах</Button>
      {paid === 0 && <Button size="sm" variant="ghost" onClick={() => onEdit({ action: "delete", loan })}>Устгах</Button>}
    </div>}
    {!!loan.payments?.length && <details className="text-sm">
      <summary className="cursor-pointer font-medium">Төлөлтийн түүх</summary>
      <ul className="mt-2 grid gap-1.5 text-muted-foreground">
        {[...loan.payments].sort((a, b) => b.date.localeCompare(a.date)).map(payment => <li key={payment.id}>
          {payment.date} · {money(payment.amount)} · {payment.expenseId ? "Гүйлгээтэй холбосон" : "Гараар бүртгэсэн"}
        </li>)}
      </ul>
    </details>}
  </article>;
}

function LoanEditor({ editor, currency, onClose }: { editor: Editor; currency: string; onClose: () => void }) {
  const loan = "loan" in editor ? editor.loan : null;
  const wantLoan = editor.action === "add" || editor.action === "edit";
  const pay = editor.action === "pay";
  const remove = editor.action === "delete";
  const id = useId();
  const action = useFinanceAction();
  const [name, setName] = useState(loan?.note ?? "");
  const [amount, setAmount] = useState(loan ? String(pay ? loanRemaining(loan) : loan.amount) : "");
  const [date, setDate] = useState(wantLoan && loan ? loan.dueDate : calendarDateInTimeZone());
  const [reminder, setReminder] = useState(loan && loanReminderDays(loan) === null ? "" : String(loan ? loanReminderDays(loan) : 7));
  const title = editor.action === "add" ? "Зээл нэмэх" : wantLoan ? "Зээл засах" : pay ? "Төлөлт бүртгэх" : "Зээл устгах";
  const expected = loan?.updatedAt ?? loan?.createdAt;

  async function save(event: FormEvent) {
    event.preventDefault();
    const result = wantLoan ? await action.submit({ action: "save-loan", targetId: loan?.id, expected, loan: {
      note: name, amount: Number(amount), dueDate: date, reminderDays: reminder === "" ? null : Number(reminder),
    } }) : pay && loan ? await action.submit({ action: "pay-loan", targetId: loan.id, payment: { amount: Number(amount), date } })
      : loan && expected ? await action.submit({ action: "delete-loan", targetId: loan.id, expected }) : null;
    if (result) onClose();
  }

  return <Dialog open onOpenChange={open => { if (!open && !action.pending) onClose(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{pay ? "Өмнө хийсэн төлөлтийг бүртгэж, зээлийн үлдэгдлийг шинэчилнэ."
          : remove && loan ? loanLabel(loan) : "Зээлийн дүн, хугацаа болон сануулах өдрөө тохируулна уу."}</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="grid gap-4">
        <fieldset disabled={action.pending || action.uncertain} className="grid gap-3">
          {wantLoan && <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`}>Зээлийн нэр</Label>
            <Input id={`${id}-name`} value={name} onChange={e => setName(e.target.value)} maxLength={120} required />
          </div>}
          {!remove && <>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-amount`}>Дүн ({currency})</Label>
              <Input id={`${id}-amount`} type="number" min="0.01" max={pay && loan ? loanRemaining(loan) : 1e12} step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-date`}>{pay ? "Төлсөн огноо" : "Төлөх хугацаа"}</Label>
              <Input id={`${id}-date`} type="date" max={pay ? calendarDateInTimeZone() : undefined} value={date} onChange={e => setDate(e.target.value)} required />
            </div>
          </>}
          {wantLoan && <div className="grid gap-1.5">
            <Label htmlFor={`${id}-reminder`}>Урьдчилж сануулах хоног</Label>
            <Input id={`${id}-reminder`} type="number" min="0" max="90" step="1" value={reminder} onChange={e => setReminder(e.target.value)} aria-describedby={`${id}-reminder-help`} />
            <span id={`${id}-reminder-help`} className="text-xs text-muted-foreground">Хоосон бол урьдчилж сануулахгүй.</span>
          </div>}
        </fieldset>
        {action.error && <p role="alert" className="text-destructive">{action.error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={action.pending} onClick={onClose}>Цуцлах</Button>
          <Button type="submit" variant={remove ? "destructive" : "default"} disabled={action.pending}>
            {action.pending ? "Хадгалж байна…" : action.uncertain ? "Дахин оролдох" : remove ? "Устгах" : "Хадгалах"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
