import { format, parseISO } from "date-fns";
import clsx from "clsx";
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  Clock,
  Flag,
  Gift,
  History,
  Landmark,
  PauseCircle,
  Pencil,
  PiggyBank,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Smartphone,
  Trash2,
  Zap,
} from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { survivalWithBillHold } from "../lib/bill-hold";
import { Collapsible } from "../components/Collapsible";
import { useActionLog } from "../hooks/useActionLog";
import { useAppData, useSettings } from "../hooks/useFinance";
import {
  groupActionLogs,
  liveCycleId,
  liveCycleLogAmounts,
  type ActionLogAmounts,
  type ActionLogEntry,
  type ActionLogSource,
  type ActionLogType,
} from "../lib/action-log";
import { formatMoney } from "../lib/format";

const SOURCE_LABEL: Record<ActionLogSource, string> = {
  ui: "App",
  sms: "SMS",
  cron: "Cron",
  api: "API",
  system: "System",
};

function logIcon(type: ActionLogType): ReactNode {
  const size = 16;
  switch (type) {
    case "expense_added":
    case "income_added":
    case "bank_debit_recorded":
      return <Plus size={size} />;
    case "expense_updated":
      return <Pencil size={size} />;
    case "expense_deleted":
    case "savings_deleted":
    case "self_tax_deleted":
    case "loan_deleted":
    case "wish_deleted":
      return <Trash2 size={size} />;
    case "savings_added":
      return <PiggyBank size={size} />;
    case "self_tax_paid":
    case "self_tax_cleared":
      return <Zap size={size} />;
    case "cycle_started":
      return <PlayCircle size={size} />;
    case "cycle_ended":
      return <Flag size={size} />;
    case "cycle_window_reset":
    case "expense_refunded":
    case "expense_refund_undone":
    case "income_recovered":
    case "income_recovery_undone":
      return <RotateCcw size={size} />;
    case "balance_retargeted":
      return <Banknote size={size} />;
    case "budget_changed":
    case "end_date_changed":
    case "payday_keep_changed":
    case "settings_changed":
      return <Settings2 size={size} />;
    case "tracking_toggled":
      return <PauseCircle size={size} />;
    case "loan_added":
    case "loan_paid":
      return <Landmark size={size} />;
    case "wish_added":
    case "wish_bought":
      return <Gift size={size} />;
    case "data_cleared":
      return <AlertTriangle size={size} />;
    case "cron_ran":
    case "cron_skipped":
    case "cron_failed":
    case "fx_refresh_succeeded":
    case "fx_refresh_failed":
      return <Clock size={size} />;
    case "api_sms":
    case "api_sms_skipped":
    case "api_sms_duplicate":
    case "api_sms_failed":
      return <Smartphone size={size} />;
    case "balance_refresh":
      return <RefreshCw size={size} />;
    default:
      return <ArrowRightLeft size={size} />;
  }
}

function logTone(type: ActionLogType): "good" | "warn" | "bad" | "accent" | undefined {
  switch (type) {
    case "expense_deleted":
    case "savings_deleted":
    case "self_tax_deleted":
    case "cron_failed":
    case "fx_refresh_failed":
    case "api_sms_failed":
    case "data_cleared":
      return "bad";
    case "self_tax_paid":
    case "self_tax_cleared":
    case "cycle_window_reset":
    case "cron_skipped":
    case "api_sms_skipped":
    case "api_sms_duplicate":
      return "warn";
    case "savings_added":
    case "cycle_started":
    case "income_added":
    case "cron_ran":
    case "fx_refresh_succeeded":
    case "wish_bought":
    case "loan_paid":
      return "good";
    case "cycle_ended":
    case "api_sms":
    case "balance_refresh":
      return "accent";
    default:
      return undefined;
  }
}

function formatLogTime(iso: string): string {
  const d = parseISO(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return format(d, "yyyy.MM.dd · HH:mm");
}

function amountParts(
  amounts: ActionLogAmounts | undefined,
  currency: string,
): string[] {
  if (!amounts) return [];
  const parts: string[] = [];
  const push = (label: string, value: number | undefined) => {
    if (typeof value === "number" && Number.isFinite(value) && value !== 0) {
      parts.push(
        label
          ? `${formatMoney(value, currency)} ${label}`
          : formatMoney(value, currency),
      );
    }
  };
  push("in", amounts.balance);
  push("spent", amounts.spent);
  push("saved", amounts.saved);
  push("self-tax", amounts.selfTax);
  if (!amounts.spent && !amounts.saved && !amounts.selfTax && !amounts.balance) {
    push("", amounts.amount);
  }
  push("spendable", amounts.spendable);
  push("/day", amounts.dailyLimit);
  push("keep", amounts.keep);
  push("left", amounts.remaining);
  push("accrued", amounts.accrued);
  return parts;
}

export function LogsPage() {
  const { data: settings } = useSettings();
  const { data: appData } = useAppData();
  const raw = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const { data: subscriptions } = useEstimates(raw);
  const { status, doc, error } = useActionLog();
  const currency = settings?.currency ?? "MNT";
  const currentCycleId = liveCycleId(appData);
  const groups = groupActionLogs(doc.entries, currentCycleId).map((group) => {
    if (group.live && appData) {
      const survival = survivalWithBillHold(appData, new Date(), subscriptions);
      return { ...group, amounts: liveCycleLogAmounts(appData, survival) };
    }
    return group;
  });

  const header = (
    <header className="page-header">
      <div>
        <p className="eyebrow">Байнгын</p>
        <h1>Үйлдлийн бүртгэл</h1>
      </div>
      <div className="header-stats">
        <div className="header-stat">
          <span className="muted">Үйл явдлууд</span>
          <strong>{doc.entries.length}</strong>
        </div>
        <div className="header-stat">
          <span className="muted">Санах</span>
          <strong>Мөнхөд</strong>
        </div>
      </div>
    </header>
  );

  if (status === "loading" && doc.entries.length === 0) {
    return (
      <div className="page">
        {header}
        <section className="card">
          <p className="muted">Тавигдах үйлдлийн бүртгэл…</p>
        </section>
      </div>
    );
  }

  if (status === "error" && doc.entries.length === 0) {
    return (
      <div className="page">
        {header}
        <section className="card">
          <p className="muted">{error || "Үйл ажиллагааны журмыг ачаалаж чадаагүй."}</p>
        </section>
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="page">
        {header}
        <section className="card">
          <p className="muted">
            Одоохондоо нэг ч зүйл бүртгэгдээгүй. Эндээс хойш зардал, цикл, cron, банк SMS нь шинэ циклийн дараа эсвэл бүх өгөгдлийг устгасны дараа ч энэ жагсаалтад үлдэнэ.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      {header}

      <p className="muted settings-desc">
        Шинэ циклүүд нь архивын зардал, энэ журмыг биш. Утгах зүйл байхгүй.
      </p>

      {groups.map((group) => {
        const summary = amountParts(group.amounts, currency);
        return (
          <Collapsible
            key={group.id}
            storageKey={`spend-log-${group.id}`}
            className="card action-log-cycle"
            defaultOpen={group.live || group.kind === "other"}
            header={
              <div className="action-log-cycle-head">
                <div className="action-log-cycle-title">
                  <History size={16} />
                  <strong>
                    {group.label}
                    {group.live ? " · амьд" : ""}
                  </strong>
                </div>
                <span className="muted">
                  {group.entries.length} үйл явдал
                  {group.entries.length === 1 ? "" : "s"}
                  {summary.length ? ` · ${summary.join(" · ")}` : ""}
                </span>
              </div>
            }
          >
            <ol className="action-log-list">
              {group.entries.map((row) => (
                <LogRow key={row.id} row={row} currency={currency} />
              ))}
            </ol>
          </Collapsible>
        );
      })}
    </div>
  );
}

function LogRow({
  row,
  currency,
}: {
  row: ActionLogEntry;
  currency: string;
}) {
  const tone = logTone(row.type);
  const amounts = amountParts(row.amounts, currency);
  return (
    <li className="action-log-row">
      <div className={clsx("action-log-icon", tone && `tone-${tone}`)}>
        {logIcon(row.type)}
      </div>
      <div className="action-log-body">
        <div className="action-log-line">
          <strong>{row.title}</strong>
          <span className="action-log-source">{SOURCE_LABEL[row.source]}</span>
        </div>
        {row.detail && <p className="action-log-detail">{row.detail}</p>}
        {amounts.length > 0 && (
          <p className="action-log-amounts">{amounts.join(" · ")}</p>
        )}
      </div>
      <time className="action-log-time" dateTime={row.at}>
        {formatLogTime(row.at)}
      </time>
    </li>
  );
}
