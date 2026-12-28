import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAppData, useLinkExpenseToBill } from "@/modules/spend/hooks/useFinance";
import { formatMoney } from "@/modules/spend/lib/format";
import { isBillLinkableExpense } from "@/modules/spend/lib/link-expense-bill";
import { getSpendCategories, type Expense } from "@/modules/spend/types";
import { billAmount } from "./lib/calc";
import type { Bill } from "./lib/types";

export function HourlyPayment({ bill, onSaved }: { bill: Bill; onSaved: () => void }) {
  const { data } = useAppData();
  const link = useLinkExpenseToBill();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Expense | null>(null);
  const [error, setError] = useState("");
  const expected = billAmount(bill);
  const search = query.trim().toLowerCase();
  const categories = useMemo(() => new Map(getSpendCategories(data.settings).map(row => [row.id, row.label])), [data.settings]);
  const eligible = useMemo(() => {
    const income = new Set(data.bankTransactions?.filter(row => row.direction === "income").map(row => row.id));
    return data.expenses.filter(row => isBillLinkableExpense(row) && (!row.smsKey || !income.has(row.smsKey)))
      .sort((a, b) => Number(b.amount === expected) - Number(a.amount === expected)
        || b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [data.bankTransactions, data.expenses, expected]);
  const choices = eligible.filter(row =>
    `${row.date} ${row.amount} ${row.note} ${categories.get(row.category) ?? row.category}`.toLowerCase().includes(search));
  const expense = choices.find(row => row.id === selected?.id && row.date === selected.date && row.amount === selected.amount);

  if (data.settings.currency !== "MNT") return <p role="alert">Зөвхөн төгрөгөөр бүртгэсэн зарлагыг холбох боломжтой.</p>;
  return (
    <form className="grid min-w-0 gap-3" onSubmit={async event => {
      event.preventDefault();
      if (!expense || link.isPending) return;
      setError("");
      try {
        await link.mutateAsync({ id: expense.id, amount: expense.amount, date: expense.date,
          note: expense.note, category: "bills", billId: bill.id, dueDate: bill.nextDue });
        onSaved();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Зарлагыг холбож чадсангүй.");
      }
    }}>
      <Input type="search" aria-label="Зарлага хайх" placeholder="Дүн, огноо, утгаар хайх" value={query}
        disabled={link.isPending} onChange={e => { setQuery(e.target.value); setSelected(null); }} />
      <fieldset className="max-h-[38dvh] min-w-0 space-y-1 overflow-y-auto" disabled={link.isPending}>
        <legend className="sr-only">Холбох зарлага</legend>
        {choices.map(row => (
          <label key={row.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 has-checked:border-ring has-checked:bg-accent">
            <input type="radio" name="expense" value={row.id} checked={expense?.id === row.id}
              onChange={() => { setSelected(row); setError(""); }} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block font-medium tabular-nums">{formatMoney(row.amount, "MNT", { precise: true })} · {row.date}</span>
              <span className="text-muted-foreground">{row.note.trim() || categories.get(row.category) || row.category}</span>
            </span>
          </label>
        ))}
        {!choices.length && <p role="status" className="text-muted-foreground">
          {search ? "Хайлтад тохирох зарлага алга." : <>Холбох зарлага алга. <Link className="underline" to="/$module"
            params={{ module: "spend" }}>Зарлага</Link> хэсэгт гүйлгээгээ бүртгээд дахин оролдоно уу.</>}
        </p>}
      </fieldset>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" disabled={!expense || link.isPending}>
        {link.isPending ? "Хадгалж байна…" : "Төлбөрийг баталгаажуулах"}
      </Button>
    </form>
  );
}
