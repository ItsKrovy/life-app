import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  Plus,
  Target,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMNT } from "@/lib/format";
import { calendarDateInTimeZone } from "@/lib/timezone";
import type { PlannerState } from "../hooks/use-planner-state";
import { targetDateAtAge } from "../lib/calendar-countdown";
import { setPlannerSettings } from "../lib/planner-store";
import {
  DEFAULT_SAVINGS_PRIORITY,
  MAX_SAVINGS_PRIORITY,
  isSavingsAmount,
  recordSavingsTransaction,
  savingsAccountBalance,
  type SavingsAccount,
} from "../lib/goals";
import { CopyAccountNumber } from "./account-number";

type AccountDialog =
  | { kind: "account"; account?: SavingsAccount }
  | { kind: "deposit" | "withdraw"; account: SavingsAccount };

export function GoalAccounts({ state }: { state: PlannerState }) {
  const [dialog, setDialog] = useState<AccountDialog | null>(null);
  const { birthday, goals, targetRetirementAge } = state.settings;
  const retirementDate = targetDateAtAge(birthday, targetRetirementAge);
  const active = goals.accounts.filter((a) => !a.archived);
  const goalTotal = goals.accounts.reduce(
    (sum, a) => sum + savingsAccountBalance(a, goals.transactions),
    0,
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Бүх хэмнэлт", value: state.settings.balance + goalTotal },
          { label: "Зорилго бүртгэл", value: goalTotal },
          { label: goals.retirementName, value: state.settings.balance },
        ].map((item, index) => (
          <Card key={index}>
            <CardContent className="pt-5">
              <p className="truncate text-sm text-muted-foreground">
                {item.label}
              </p>
              <p className="mt-2 break-words text-2xl font-semibold tabular-nums">
                {formatMNT(item.value)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Хадгаламжийн данс</h2>
        <Button onClick={() => setDialog({ kind: "account" })}>
          <Plus className="size-4" /> Хадгаламж нэмэх
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-sky-500/25 bg-sky-500/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="size-5 text-sky-500" />
              {goals.retirementName}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Хамтарсан хэмнэлт · Насандаа эцсийн хугацаа {targetRetirementAge}
              {retirementDate && <> · <time dateTime={retirementDate}>{retirementDate}</time></>}
            </p>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {formatMNT(state.settings.balance)}
            </p>
            <Button asChild variant="outline" className="mt-4">
              <Link
                to="/$module/$"
                params={{ module: "savings", _splat: "retirement" }}
              >
                Нээлттэй тэтгэврийн төлөвлөх систем
              </Link>
            </Button>
          </CardContent>
        </Card>
        {active.map((account) => {
          const balance = savingsAccountBalance(account, goals.transactions);
          const target = account.targetAmount;
          const progress =
            target === null
              ? 0
              : Math.min(100, Math.max(0, (balance / target) * 100));
          return (
            <Card key={account.id}>
              <CardHeader className="flex-row items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="break-words">{account.name}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Ач холбогдол {account.priority}/{MAX_SAVINGS_PRIORITY}
                    {account.targetDate
                      ? ` · Зорилго ${account.targetDate}`
                      : " · Таны хурдтайгаар"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Засах ${account.name}`}
                  onClick={() => setDialog({ kind: "account", account })}
                >
                  <Pencil className="size-4" />
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="break-words text-2xl font-semibold tabular-nums">
                  {formatMNT(balance)}{" "}
                  {target !== null && (
                    <span className="text-sm font-normal text-muted-foreground">
                      нь {formatMNT(target)}
                    </span>
                  )}
                </p>
                {target !== null && (
                  <>
                    <div
                      role="progressbar"
                      aria-label={`${account.name} дэвшил`}
                      aria-valuenow={Math.round(progress)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-2 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-sky-500 transition-all"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {balance >= target
                        ? "Зорилго хүрсэн"
                        : `${formatMNT(target - balance)} явах`}
                    </p>
                  </>
                )}
                {account.accountNumber && (
                  <CopyAccountNumber
                    accountNumber={account.accountNumber}
                    compact
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDialog({ kind: "deposit", account })}
                  >
                    <ArrowDownLeft className="size-4" />
                    Бүртгэлийн хадгаламж
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDialog({ kind: "withdraw", account })}
                  >
                    <ArrowUpRight className="size-4" />
                    Тасалбаруулна
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {active.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="flex h-full flex-col items-start justify-center gap-3 py-8">
              <Target className="size-8 text-sky-500" />
              <h3 className="font-semibold">Эхний зорилгоо тавь</h3>
              <p className="text-sm text-muted-foreground">
                Машин, консоль эсвэл өөр юу ч худалдаж авахаар мөнгө гарга. Хэрэв танд байгаа бол зорилт нэмээрэй.
              </p>
              <Button
                variant="outline"
                onClick={() => setDialog({ kind: "account" })}
              >
                Хадгаламжийн данс үүсгэх
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
      {goals.accounts.some((a) => a.archived) && (
        <details className="rounded-xl border p-4">
          <summary className="cursor-pointer text-sm font-medium">
            Архивчилсан данс
          </summary>
          <div className="mt-3 space-y-2">
            {goals.accounts
              .filter((a) => a.archived)
              .map((a) => (
                <div
                  className="flex items-center justify-between gap-2 text-sm"
                  key={a.id}
                >
                  <span>
                    {a.name} ·{" "}
                    {formatMNT(savingsAccountBalance(a, goals.transactions))}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setPlannerSettings((p) => ({
                        ...p,
                        goals: {
                          ...p.goals,
                          accounts: p.goals.accounts.map((row) =>
                            row.id === a.id ? { ...row, archived: false } : row,
                          ),
                        },
                      }))
                    }
                  >
                    Санах
                  </Button>
                </div>
              ))}
          </div>
        </details>
      )}
      {goals.transactions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Сүүлийн үеийн зорилгын үйл ажиллагаа</CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {[...goals.transactions]
              .reverse()
              .slice(0, 15)
              .map((t) => (
                <div
                  key={t.id}
                  className="flex items-start justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {goals.accounts.find((a) => a.id === t.accountId)?.name ??
                        "Хадгаламжийн данс"}
                    </p>
                    <p className="break-words text-muted-foreground">
                      {t.date}
                      {t.note ? ` · ${t.note}` : ""}
                    </p>
                  </div>
                  <p className="shrink-0 tabular-nums">
                    {t.amount > 0 ? "+" : "−"}
                    {formatMNT(Math.abs(t.amount))}
                  </p>
                </div>
              ))}
          </CardContent>
        </Card>
      )}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {dialog && (
            <AccountEditor
              key={`${dialog.kind}-${dialog.account?.id ?? "new"}`}
              dialog={dialog}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AccountEditor({
  dialog,
  onClose,
}: {
  dialog: AccountDialog;
  onClose: () => void;
}) {
  const account = dialog.account;
  const editing = dialog.kind === "account";
  const [name, setName] = useState(account?.name ?? "");
  const [target, setTarget] = useState(
    account?.targetAmount == null ? "" : String(account.targetAmount),
  );
  const [amount, setAmount] = useState("");
  const [opening, setOpening] = useState("0");
  const [priority, setPriority] = useState(
    account?.priority ?? DEFAULT_SAVINGS_PRIORITY,
  );
  const [targetDate, setTargetDate] = useState(account?.targetDate ?? "");
  const [number, setNumber] = useState(account?.accountNumber ?? "");
  const [date, setDate] = useState(calendarDateInTimeZone("Asia/Ulaanbaatar"));
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (editing) {
        const targetAmount = target.trim() ? Number(target) : null;
        if (
          !name.trim() ||
          (targetAmount !== null &&
            (!isSavingsAmount(targetAmount) || targetAmount <= 0)) ||
          (!account && !isSavingsAmount(Number(opening)))
        )
          throw new Error(
            "Нэр, хүчин төгөлдөр нээлтийн тэнцвэр, тодорхойлсон тохиолдолд эерэг зорилтыг оруулна уу.",
          );
        const fields = {
          name: name.trim(),
          targetAmount,
          priority,
          targetDate: targetDate || null,
          accountNumber: number.trim(),
        };
        const changed = account
          ? Object.fromEntries(
              Object.entries(fields).filter(
                ([key, value]) => account[key as keyof typeof fields] !== value,
              ),
            )
          : {};
        const next: SavingsAccount = {
          id: crypto.randomUUID(),
          ...fields,
          openingBalance: Number(opening),
          archived: false,
        };
        setPlannerSettings((p) => ({
          ...p,
          goals: {
            ...p.goals,
            accounts: account
              ? p.goals.accounts.map((a) =>
                  a.id === account.id ? { ...a, ...changed } : a,
                )
              : [...p.goals.accounts, next],
          },
        }));
      } else {
        if (!isSavingsAmount(Number(amount)) || Number(amount) <= 0)
          throw new Error("Зуунаас илүү их хэмжээг оруулна уу.");
        const transaction = {
          id: crypto.randomUUID(),
          accountId: account!.id,
          amount: Number(amount) * (dialog.kind === "withdraw" ? -1 : 1),
          date,
          note,
        };
        setPlannerSettings((p) => ({
          ...p,
          goals: recordSavingsTransaction(p.goals, transaction),
        }));
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Сахиж чадаагүй.");
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {editing
            ? account
              ? "Хадгаламжийн дансыг засварлах"
              : "Шинэ хадгаламжийн данс"
            : dialog.kind === "deposit"
              ? `Хадгалах ${account!.name}`
              : `Урьдчилан сэргийлэх ${account!.name}`}
        </DialogTitle>
        <DialogDescription>
          {editing
            ? "MNT-д зориулсан энгийн хэмнэлтийн зорилт. Зээлийн тооцоо хийх шаардлагагүй."
            : "Банкдаа хийсэн шилжүүлэлтийг бүртгэнэ. Энэ нь таны хадгаламжийн хяналтын системээ шинэчлэнэ."}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        {editing ? (
          <>
            <div className="space-y-2">
              <Label htmlFor="goal-name">Хадгаламжийн нэр</Label>
              <Input
                id="goal-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Шинэ GPU"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="goal-target">Зорилтот хэмжээ (MNT, сонголтгүй)</Label>
              <Input
                id="goal-target"
                type="number"
                min="0.01"
                step="0.01"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </div>
            {!account && (
              <div className="space-y-2">
                <Label htmlFor="goal-opening">Өмнө нь хадгалсан (MNT)</Label>
                <Input
                  id="goal-opening"
                  type="number"
                  min="0"
                  step="0.01"
                  value={opening}
                  onChange={(e) => setOpening(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="goal-priority">Ач холбогдол (1–10)</Label>
              <Select
                value={String(priority)}
                onValueChange={(value) => setPriority(Number(value))}
              >
                <SelectTrigger id="goal-priority" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: MAX_SAVINGS_PRIORITY }, (_, index) => {
                    const level = index + 1;
                    return (
                      <SelectItem key={level} value={String(level)}>
                        {level}
                        {level === 1 && " · Хамгийн бага"}
                        {level === MAX_SAVINGS_PRIORITY && " · Хамгийн чухал"}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="goal-date">Зорилготой өдөр (зөвчлөх боломжтой)</Label>
              <Input
                id="goal-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="goal-number">
                Банкны дансны дугаар (зөвхөн сонголттой)
              </Label>
              <Input
                id="goal-number"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                maxLength={100}
              />
            </div>
          </>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="transfer-amount">хэмжээ (MNT)</Label>
              <Input
                id="transfer-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="transfer-date">Хөдөлгөөнт өдөр</Label>
              <Input
                id="transfer-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="transfer-note">Анхааруулга (зөвчлөх боломжгүй)</Label>
              <Input
                id="transfer-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={240}
              />
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {editing && account && (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                setPlannerSettings((p) => ({
                  ...p,
                  goals: {
                    ...p.goals,
                    accounts: p.goals.accounts.map((a) =>
                      a.id === account.id ? { ...a, archived: true } : a,
                    ),
                  },
                }));
                onClose();
              }}
            >
              <Archive className="size-4" />
              Архивлах
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Цуцлах
          </Button>
          <Button type="submit">
            {editing ? "Санах данс" : "Бүртгэлийн шилжүүлэлт"}
          </Button>
        </div>
      </form>
    </>
  );
}
