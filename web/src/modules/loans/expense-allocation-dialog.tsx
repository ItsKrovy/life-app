import { useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getPlannerSnapshot, getServerPlannerSnapshot, subscribePlanner } from "@/modules/savings/lib/planner-store";
import { RETIREMENT_ACCOUNT_ID } from "@/modules/savings/lib/goals";
import { formatMoney } from "@/modules/spend/lib/format";
import { activeLoans, loanLabel, loanRemaining, sortByDueDate } from "@/modules/spend/lib/loans";
import { useLoans } from "@/modules/spend/hooks/useFinance";
import type { Expense } from "@/modules/spend/types";
import { useFinanceAction } from "./use-finance-action";

export function ExpenseAllocationDialog({ expense, kind, currency, onClose }: {
  expense: Pick<Expense, "id" | "amount" | "date">;
  kind: "savings" | "loan";
  currency: string;
  onClose: () => void;
}) {
  const inputId = useId();
  const [target, setTarget] = useState("");
  const planner = useSyncExternalStore(subscribePlanner, getPlannerSnapshot, getServerPlannerSnapshot);
  const { data: loans } = useLoans();
  const action = useFinanceAction();
  const toSavings = kind === "savings";
  const choices = toSavings
    ? [{ id: RETIREMENT_ACCOUNT_ID, label: planner.goals.retirementName },
        ...planner.goals.accounts.filter(account => !account.archived).map(account => ({ id: account.id, label: account.name }))]
    : sortByDueDate(activeLoans(loans)).filter(loan => loanRemaining(loan) >= expense.amount)
        .map(loan => ({ id: loan.id, label: `${loanLabel(loan)} · ${formatMoney(loanRemaining(loan), currency, { precise: true })}` }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!target || (!action.uncertain && !choices.some(choice => choice.id === target))) return;
    const result = await action.submit({ action: toSavings ? "deposit-expense" : "pay-loan", targetId: target, expense });
    if (result) onClose();
  }

  return <Dialog open onOpenChange={open => { if (!open && !action.pending) onClose(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{toSavings ? "Хадгаламжид орлого нэмэх" : "Зээлийн төлөлтөөр бүртгэх"}</DialogTitle>
        <DialogDescription>{formatMoney(expense.amount, currency, { precise: true })} · {expense.date}</DialogDescription>
      </DialogHeader>
      {choices.length || action.uncertain ? <form onSubmit={save} className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor={inputId}>{toSavings ? "Хадгаламжийн данс" : "Зээл"}</Label>
          <Select value={target} onValueChange={setTarget} disabled={action.pending || action.uncertain}>
            <SelectTrigger id={inputId} className="w-full"><SelectValue placeholder="Сонгох" /></SelectTrigger>
            <SelectContent>{choices.map(choice => <SelectItem key={choice.id} value={choice.id}>{choice.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {action.error && <p role="alert" className="text-destructive">{action.error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={action.pending} onClick={onClose}>Цуцлах</Button>
          <Button disabled={action.pending || (!action.uncertain && !choices.some(choice => choice.id === target))}>
            {action.pending ? "Хадгалж байна…" : action.uncertain ? "Дахин оролдох" : "Бүртгэх"}
          </Button>
        </DialogFooter>
      </form> : <>
        <p>Энэ дүнг бүртгэх боломжтой зээл алга.</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>Хаах</Button></DialogFooter>
      </>}
    </DialogContent>
  </Dialog>;
}
