import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { lifetimeExpenses } from "@/modules/spend/lib/archive";
import { transactionRows, type TransactionRow } from "@/modules/spend/lib/bank-ledger";
import { bankRefundOptions } from "@/modules/spend/lib/bank-refund";
import { formatMoney } from "@/modules/spend/lib/format";
import { getCategory, isRecoveryIncome, isRefundedExpense, type AppSettings } from "@/modules/spend/types";

export function useLedgerRows() {
  const { data } = useAppData();
  const rows = useMemo(
    () =>
      transactionRows(
        lifetimeExpenses(data),
        data.bankTransactions ?? [],
        data.incomeBetFlags,
        data.bankCategoryLabels,
      ),
    [data],
  );
  const refunds = useMemo(() => bankRefundOptions(data), [data]);
  return { rows, settings: data.settings, refunds };
}

export function transactionLabel(row: TransactionRow, settings: AppSettings, refunds: ReturnType<typeof bankRefundOptions>) {
  const incoming = row.bank?.direction === "income" || isRecoveryIncome(row);
  const partner = row.bank && refunds.get(row.bank.id)?.partner;
  const category = incoming
    ? partner ? "Буцаалт" : "Орлого"
    : row.bankOnly && !row.bankCategorized
      ? "Банкны төлбөр"
      : getCategory(row.category, settings).label;
  return { incoming, category, title: row.note.trim() || category, partner,
    refunded: isRefundedExpense(row) || Boolean(!incoming && partner) };
}

export function describeTransaction(row: TransactionRow, settings: AppSettings, refunds: ReturnType<typeof bankRefundOptions>) {
  const label = transactionLabel(row, settings, refunds);
  const amount = formatMoney(Math.abs(row.bank?.amount ?? row.amount), settings.currency || "MNT", {
    precise: true,
  });
  return { ...label, amount: (label.incoming ? "+" : "−") + amount };
}

type DetailsProps = { id: string; onClose: () => void };

export function TransactionDetails(props: DetailsProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto p-6">
        <TransactionSummary {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function TransactionSummary({ id, onClose }: DetailsProps) {
  const { rows, settings, refunds } = useLedgerRows();
  const row = rows.find((row) => row.id === id);
  const detail = row && describeTransaction(row, settings, refunds);
  return (
    <>
      <DialogTitle>Гүйлгээний мэдээлэл</DialogTitle>
      <DialogDescription className="break-words">{detail?.title ?? "Гүйлгээ олдсонгүй."}</DialogDescription>
      {row && detail && (
        <>
          <strong className="text-3xl font-bold tracking-tight wrap-anywhere">{detail.amount}</strong>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 text-sm [&_dt]:text-muted-foreground [&_dd]:text-right [&_dd]:wrap-anywhere">
            <dt>Огноо</dt>
            <dd>{row.date}</dd>
            <dt>Ангилал</dt>
            <dd>{detail.category}</dd>
            {row.bank && (
              <>
                <dt>Тухайн үеийн үлдэгдэл</dt>
                <dd>{formatMoney(row.bank.balance, settings.currency, { precise: true })}</dd>
              </>
            )}
            {detail.refunded && (
              <>
                <dt>Төлөв</dt>
                <dd>Буцаасан</dd>
              </>
            )}
            {detail.partner && (
              <>
                <dt>{detail.incoming ? "Анхны төлбөр" : "Буцаалт"}</dt>
                <dd>
                  {detail.partner.note || (detail.incoming ? "Банкны зарлага" : "Банкны орлого")}
                  <br />{detail.partner.date} · {detail.incoming ? "−" : "+"}
                  {formatMoney(detail.partner.amount, settings.currency, { precise: true })}
                </dd>
              </>
            )}
          </dl>
        </>
      )}
      <Link
        to="/$module/$"
        params={{ module: "spend", _splat: "transactions" }}
        onClick={onClose}
        className="v2-primary-button"
      >
        Бүх гүйлгээ <ArrowRight size={17} />
      </Link>
    </>
  );
}
