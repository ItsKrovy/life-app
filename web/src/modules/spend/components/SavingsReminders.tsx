import { useEffect, useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { calendarDateInTimeZone } from "@/lib/timezone";
import {
  ArrowDownLeft,
  Bell,
  Check,
  Landmark,
  LoaderCircle,
} from "lucide-react";
import { usePlannerState } from "@/modules/savings/hooks/use-planner-state";
import { netAfterTax, round2 } from "@/modules/savings/lib/calc";
import {
  completeSavingsReminder,
  initializeSavingsReminders,
  skipSavingsReminder,
  reconcileSavingsTransfers,
} from "@/modules/savings/lib/bridge";
import {
  pendingSavingsReminders,
  type SavingsReminder,
} from "@/modules/savings/lib/reminders";
import { useAppData } from "../hooks/useFinance";
import { formatMoney } from "../lib/format";

function ReminderRow({
  reminder,
  currency,
  taxRate,
  onComplete,
  onSkip,
}: {
  reminder: SavingsReminder;
  currency: string;
  taxRate: number;
  onComplete: (message: string) => void;
  onSkip: (message: string) => void;
}) {
  const interest = reminder.kind === "interest";
  const [amountBasis, setAmountBasis] = useState<"gross" | "net">("gross");
  const [amounts, setAmounts] = useState(() => ({
    gross: reminder.estimatedGross == null ? "" : String(reminder.estimatedGross),
    net: interest ? String(reminder.suggestedAmount) : "",
  }));
  const basis = interest ? amountBasis : "net";
  const amount = amounts[basis];
  const enteredAmount = Number(amount);
  const recordedAmount = interest && basis === "gross"
    ? netAfterTax(enteredAmount, taxRate)
    : enteredAmount;
  const validPreview = amount.trim() !== "" && Number.isFinite(enteredAmount)
    && enteredAmount >= 0 && enteredAmount <= Number.MAX_SAFE_INTEGER / 100;
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [creditDate, setCreditDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  return (
    <form
      className="v2-reminder-row"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setError("");
        try {
          if (!amount.trim()) throw new Error("Enter the actual amount first.");
          await completeSavingsReminder(
            reminder,
            recordedAmount,
            creditDate,
          );
          onComplete(
            `${interest ? "Interest" : "Transfer"} recorded in Savings: ${formatMoney(recordedAmount, currency, { precise: true })}.`,
          );
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not save. Please try again.",
          );
        } finally {
          setPending(false);
        }
      }}
    >
      <span className="v2-reminder-icon">
        {interest ? <Landmark size={19} /> : <ArrowDownLeft size={19} />}
      </span>
      <div className="v2-reminder-copy">
        <div>
          <strong>
            {interest
              ? "Hey, it’s a new month!"
              : "Your monthly self-tax."}
          </strong>
          <span className="v2-reminder-period">{reminder.label}</span>
        </div>
        <p>
          {interest
            ? `Enter last month’s interest as shown by your bank, before or after tax. Earning period ${reminder.earningMonth}. Estimated before tax ${formatMoney(reminder.estimatedGross ?? 0, currency)} · estimated tax ${formatMoney(reminder.estimatedTax ?? 0, currency)} · expected net credit ${formatMoney(reminder.estimatedNet ?? 0, currency)}.`
            : `Have you sent ${formatMoney(reminder.suggestedAmount, currency)} to savings? That's your self-tax for this cycle.`}
        </p>
      </div>
      <div className="v2-reminder-entry">
        {interest && (
          <select
            className="v2-interest-basis"
            aria-label={`Interest amount basis for ${reminder.label}`}
            value={amountBasis}
            onChange={(event) => setAmountBasis(event.target.value === "gross" ? "gross" : "net")}
            disabled={pending}
          >
            <option value="gross">Before tax</option>
            <option value="net">After tax</option>
          </select>
        )}
        <label className="sr-only" htmlFor={reminder.id}>
          {interest ? `Interest ${basis === "gross" ? "before" : "after"} tax` : "Amount transferred"} for{" "}
          {reminder.label}
        </label>
        <div className="v2-money-input">
          <span>{currency === "MNT" ? "₮" : currency}</span>
          <input
            id={reminder.id}
            type="number"
            inputMode="decimal"
            min={interest ? 0 : 0.01}
            max={Number.MAX_SAFE_INTEGER / 100}
            step="0.01"
            required
            placeholder={interest ? "0.00" : String(reminder.suggestedAmount || "")}
            value={amount}
            onChange={(event) => setAmounts((previous) => ({ ...previous, [basis]: event.target.value }))}
            aria-describedby={[
              interest ? `${reminder.id}-preview` : "",
              error ? `${reminder.id}-error` : "",
            ].filter(Boolean).join(" ") || undefined}
          />
        </div>
        {interest ? (
          <input
            type="date"
            aria-label={`Actual credit date for ${reminder.label}`}
            value={creditDate}
            onChange={(event) => setCreditDate(event.target.value)}
            required
          />
        ) : null}
        <button type="submit" disabled={pending}>
          {pending ? (
            <LoaderCircle size={15} className="animate-spin" />
          ) : (
            <Check size={15} />
          )}
          {interest ? "Confirm and apply to Savings" : "Record transfer"}
        </button>
        {!interest ? <button
          type="button"
          className="v2-reminder-skip"
          disabled={pending}
          onClick={() => {
            setPending(true);
            setError("");
            try {
              skipSavingsReminder(
                reminder,
                format(new Date(), "yyyy-MM-dd"),
              );
              onSkip(`${interest ? "Interest" : "Transfer"} reminder skipped.`);
            } catch (err) {
              setError(
                err instanceof Error
                  ? err.message
                  : "Could not skip. Please try again.",
              );
            } finally {
              setPending(false);
            }
          }}
        >
          Skip
        </button> : null}
        {interest && (
          <p id={`${reminder.id}-preview`} className="v2-interest-preview" aria-live="polite">
            {validPreview ? (
              <>
                {basis === "gross"
                  ? `${taxRate}% tax: ${formatMoney(round2(enteredAmount - recordedAmount), currency, { precise: true })} · `
                  : "Tax already deducted · "}
                Add to Savings: <strong>{formatMoney(recordedAmount, currency, { precise: true })}</strong>
              </>
            ) : basis === "gross"
              ? `Enter the amount before tax. We’ll deduct ${taxRate}% automatically.`
              : "Enter the amount after tax. We’ll save it as entered."}
          </p>
        )}
      </div>
      {error && (
        <p id={`${reminder.id}-error`} className="v2-form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

// Re-evaluate at local midnight and when returning to a tab left open overnight.
const subscribeDate = (listener: () => void) => {
  const timer = window.setInterval(listener, 30_000);
  window.addEventListener("focus", listener);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", listener);
  };
};
const getDate = () => calendarDateInTimeZone();

export function SavingsReminders() {
  const { data, isLoading } = useAppData();
  const { settings, storageInfo, hydrated } = usePlannerState();
  const today = useSyncExternalStore(subscribeDate, getDate, getDate);
  const [message, setMessage] = useState("");
  const ready =
    hydrated &&
    !isLoading &&
    !["boot", "loading", "conflict"].includes(storageInfo.status);
  useEffect(() => {
    if (
      ready &&
      storageInfo.status !== "syncing" &&
      !settings.reminderStartMonth
    )
      initializeSavingsReminders(today.slice(0, 7));
  }, [ready, settings.reminderStartMonth, today, storageInfo.status]);
  useEffect(() => {
    if (ready) void reconcileSavingsTransfers().catch(() => {
      setMessage("Transfer recorded; completing self-tax sync is pending. Retry when storage is available.");
    });
  }, [ready, settings, data]);
  const reminders = ready
    ? pendingSavingsReminders(data, settings, new Date(`${today}T12:00:00`))
    : [];
  return (
    <div className="v2-reminders" id="savings-reminders">
      <div role="status" className={message ? "v2-success-notice" : "sr-only"}>
        {message && (
          <>
            <Check size={16} />
            {message}{" "}
            {storageInfo.status === "synced"
              ? ""
              : "Saved locally; cloud sync is pending."}
          </>
        )}
      </div>
      {reminders.length > 0 && (
        <section className="v2-action-center" aria-label="Savings reminders">
          <header>
            <div>
              <Bell size={15} />
              <span>A MOMENT FOR YOUR MONEY</span>
              <b>{reminders.length}</b>
            </div>
            <span>Stays here until recorded</span>
          </header>
          {reminders.map((reminder) => (
            <ReminderRow
              key={reminder.id}
              reminder={reminder}
              currency="MNT"
              taxRate={settings.taxRate}
              onComplete={setMessage}
              onSkip={setMessage}
            />
          ))}
          <footer>
            Record only money already received or transferred. This updates your
            Savings balance.
          </footer>
        </section>
      )}
    </div>
  );
}
