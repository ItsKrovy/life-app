import { useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  Plus,
  Shield,
  Target,
  Trash2,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
  EMERGENCY_FUND_ACCOUNT_ID,
  MAX_SAVINGS_PRIORITY,
  deleteSavingsAccount,
  emergencyFundAccount,
  isSavingsAmount,
  recordSavingsTransaction,
  savingsAccountBalance,
  type SavingsAccount,
  type SavingsGoals,
  type SavingsTransaction,
} from "../lib/goals";
import { CopyAccountNumber } from "./account-number";

type AccountDialog =
  | { kind: "account"; account?: SavingsAccount }
  | { kind: "deposit" | "withdraw"; account: SavingsAccount }
  | { kind: "delete"; account: SavingsAccount };

export function GoalAccounts({ state }: { state: PlannerState }) {
  const [dialog, setDialog] = useState<AccountDialog | null>(null);
  const addAccount = useRef<HTMLButtonElement>(null);
  const { birthday, goals, targetRetirementAge } = state.settings;
  const linkedAccounts = new Set(goals.transactions.filter(row => row.sourceExpenseId).map(row => row.accountId));
  const retirementDate = targetDateAtAge(birthday, targetRetirementAge);
  const emergencyFund = emergencyFundAccount(goals);
  const emergencyBalance = savingsAccountBalance(emergencyFund, goals.transactions);
  const goalAccounts = goals.accounts.filter((a) => a.id !== EMERGENCY_FUND_ACCOUNT_ID);
  const active = goalAccounts.filter((a) => !a.archived);
  const archived = goalAccounts.filter((a) => a.archived);
  const goalTotal = goalAccounts.reduce(
    (sum, a) => sum + savingsAccountBalance(a, goals.transactions),
    0,
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Нийт хадгаламж", value: state.settings.balance + emergencyBalance + goalTotal },
          { label: "Зорилтот дансны үлдэгдэл", value: goalTotal },
          { label: goals.retirementName, value: state.settings.balance },
          { label: emergencyFund.name, value: emergencyBalance },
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
        <Card className="border-emerald-500/25 bg-emerald-500/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="size-5 text-emerald-600 dark:text-emerald-400" />
              {emergencyFund.name}
            </CardTitle>
            <p className="text-sm text-muted-foreground">Гэнэтийн хэрэгцээнд зориулсан нөөц</p>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMNT(emergencyBalance)}</p>
            <Button asChild variant="outline" className="mt-4">
              <Link to="/$module/$" params={{ module: "savings", _splat: "emergency-fund" }}>
                Сангаа нээх
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Хадгаламжийн данс</h2>
        <Button ref={addAccount} onClick={() => setDialog({ kind: "account" })}>
          <Plus className="size-4" /> Хадгаламж нэмэх
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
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
                      ? ` · Зорилтот огноо ${account.targetDate}`
                      : " · яваандаа"}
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
                      Зорилго {formatMNT(target)}
                    </span>
                  )}
                </p>
                {target !== null && (
                  <>
                    <div
                      role="progressbar"
                      aria-label={`${account.name} зорилгын ахиц`}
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
                        ? "Зорилгодоо хүрсэн"
                        : `Зорилгод хүрэхэд ${formatMNT(target - balance)} дутуу`}
                    </p>
                  </>
                )}
                {account.accountNumber && (
                  <CopyAccountNumber
                    accountNumber={account.accountNumber}
                    compact
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <AccountTransferButtons account={account} onOpen={setDialog} />
                  {!linkedAccounts.has(account.id) && <DeleteSavingsButton account={account} onOpen={setDialog} />}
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
      {archived.length > 0 && (
        <details className="rounded-xl border p-4">
          <summary className="cursor-pointer text-sm font-medium">
            Архивчилсан данс
          </summary>
          <div className="mt-3 space-y-2">
            {archived.map((a) => (
                <div
                  className="flex items-center justify-between gap-2 text-sm"
                  key={a.id}
                >
                  <span>
                    {a.name} ·{" "}
                    {formatMNT(savingsAccountBalance(a, goals.transactions))}
                  </span>
                  <div className="flex flex-wrap justify-end gap-2">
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
                    {!linkedAccounts.has(a.id) && <DeleteSavingsButton account={a} onOpen={setDialog} />}
                  </div>
                </div>
              ))}
          </div>
        </details>
      )}
      <SavingsActivity
        title="Сүүлийн үеийн зорилгын үйл ажиллагаа"
        transactions={goals.transactions.filter(({ accountId }) => accountId !== EMERGENCY_FUND_ACCOUNT_ID)}
        accounts={goalAccounts}
      />
      <SavingsAccountDialog
        dialog={dialog}
        onClose={() => setDialog(null)}
        focusFallback={() => addAccount.current?.focus()}
      />
    </div>
  );
}

function DeleteSavingsButton({ account, onOpen }: {
  account: SavingsAccount;
  onOpen: (dialog: AccountDialog) => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-destructive"
      aria-label={`Хадгаламж устгах · ${account.name}`}
      onClick={() => onOpen({ kind: "delete", account })}
    >
      <Trash2 className="size-4" /> Хадгаламж устгах
    </Button>
  );
}

export function EmergencyFund({ goals }: { goals: SavingsGoals }) {
  const [dialog, setDialog] = useState<AccountDialog | null>(null);
  const account = emergencyFundAccount(goals);
  const balance = savingsAccountBalance(account, goals.transactions);
  const transactions = goals.transactions.filter(({ accountId }) => accountId === account.id);
  return (
    <>
      <Card className="border-emerald-500/25 bg-emerald-500/5">
        <CardHeader>
          <CardTitle>Сангийн үлдэгдэл</CardTitle>
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "account", account })}>
              <Pencil className="size-4" /> Сангийн тохиргоо
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="break-words text-3xl font-semibold tabular-nums">{formatMNT(balance)}</p>
          {account.targetAmount !== null && (
            <p className="text-sm text-muted-foreground">
              Зорилго {formatMNT(account.targetAmount)} · {balance >= account.targetAmount
                ? "Зорилгодоо хүрсэн"
                : `${formatMNT(account.targetAmount - balance)} дутуу`}
            </p>
          )}
          {account.accountNumber && <CopyAccountNumber accountNumber={account.accountNumber} compact />}
          <AccountTransferButtons account={account} onOpen={setDialog} />
        </CardContent>
      </Card>
      <SavingsActivity title="Сангийн гүйлгээ" transactions={transactions} />
      <SavingsAccountDialog dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
}

function AccountTransferButtons({ account, onOpen }: {
  account: SavingsAccount;
  onOpen: (dialog: AccountDialog) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={() => onOpen({ kind: "deposit", account })}>
        <ArrowDownLeft className="size-4" /> Орлого бүртгэл
      </Button>
      <Button variant="ghost" size="sm" onClick={() => onOpen({ kind: "withdraw", account })}>
        <ArrowUpRight className="size-4" /> Зарлага
      </Button>
    </div>
  );
}

function SavingsActivity({ title, transactions, accounts }: {
  title: string;
  transactions: SavingsTransaction[];
  accounts?: SavingsAccount[];
}) {
  if (transactions.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y">
        {transactions.slice(-15).reverse().map((t) => (
          <div key={t.id} className="flex items-start justify-between gap-3 py-3 text-sm">
            <div className="min-w-0">
              {accounts && (
                <p className="break-words font-medium">
                  {accounts.find((a) => a.id === t.accountId)?.name ?? "Хадгаламжийн данс"}
                </p>
              )}
              <p className="break-words text-muted-foreground">
                {t.date}
                {t.note ? ` · ${t.note}` : ""}
              </p>
            </div>
            <p className="shrink-0 tabular-nums">
              {t.amount > 0 ? "+" : "−"}{formatMNT(Math.abs(t.amount))}
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function SavingsAccountDialog({ dialog, onClose, focusFallback }: {
  dialog: AccountDialog | null;
  onClose: () => void;
  focusFallback?: () => void;
}) {
  const previousFocus = useRef<HTMLElement>(null);
  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        showCloseButton={dialog?.kind !== "delete"}
        {...(dialog?.kind === "deposit" || dialog?.kind === "withdraw" ? { "aria-describedby": undefined } : {})}
        onOpenAutoFocus={() => {
          previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          if (previousFocus.current?.isConnected) {
            event.preventDefault();
            previousFocus.current.focus();
          } else if (focusFallback) {
            event.preventDefault();
            focusFallback();
          }
        }}
      >
        {dialog?.kind === "delete" ? (
          <>
            <DialogHeader>
              <DialogTitle>Хадгаламж устгах</DialogTitle>
              <DialogDescription className="break-words">
                «{dialog.account.name}» данс болон Life-д бүртгэсэн гүйлгээг нь устгах уу?
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Цуцлах</Button>
              <Button variant="destructive" onClick={() => {
                const { id } = dialog.account;
                setPlannerSettings((p) => {
                  const goals = deleteSavingsAccount(p.goals, id);
                  return goals === p.goals ? p : { ...p, goals };
                });
                onClose();
              }}>
                Устгах
              </Button>
            </DialogFooter>
          </>
        ) : dialog && (
          <AccountEditor
            key={`${dialog.kind}-${dialog.account?.id ?? "new"}`}
            dialog={dialog}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AccountEditor({
  dialog,
  onClose,
}: {
  dialog: Exclude<AccountDialog, { kind: "delete" }>;
  onClose: () => void;
}) {
  const account = dialog.account;
  const editing = dialog.kind === "account";
  const emergencyFund = account?.id === EMERGENCY_FUND_ACCOUNT_ID;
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
          targetAmount,
          accountNumber: number.trim(),
          name: name.trim(),
          priority,
          targetDate: targetDate || null,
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
            ? emergencyFund
              ? "Сангийн тохиргоо"
              : account ? "Хадгаламжийн дансыг засварлах" : "Шинэ хадгаламжийн данс"
            : dialog.kind === "deposit"
              ? `Орлого бүртгэл · ${account!.name}`
              : `Зарлага бүртгэх · ${account!.name}`}
        </DialogTitle>
        {editing && <DialogDescription>Төгрөгөөр хадгаламжийн зорилгоо тохируулна.</DialogDescription>}
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        {editing ? (
          <>
            {!emergencyFund && <div className="space-y-2">
              <Label htmlFor="goal-name">Хадгаламжийн нэр</Label>
              <Input
                id="goal-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Шинэ GPU"
                required
              />
            </div>}
            <div className="space-y-2">
              <Label htmlFor="goal-target">Зорилтот дүн (₮, заавал биш)</Label>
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
            {!emergencyFund && <div className="space-y-2">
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
            </div>}
            {!emergencyFund && <div className="space-y-2">
              <Label htmlFor="goal-date">Зорилтот огноо (заавал биш)</Label>
              <Input
                id="goal-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </div>}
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
              <Label htmlFor="transfer-amount">Дүн (₮)</Label>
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
              <Label htmlFor="transfer-date">Гүйлгээний огноо</Label>
              <Input
                id="transfer-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="transfer-note">Тэмдэглэл (заавал биш)</Label>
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
          {editing && account && !emergencyFund && (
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
            {editing ? "Данс хадгалах" : "Гүйлгээ бүртгэх"}
          </Button>
        </div>
      </form>
    </>
  );
}
