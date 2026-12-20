import { useEffect, useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { calendarDateInTimeZone } from "@/lib/timezone";
import {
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
} from "@/modules/savings/lib/bridge";
import {
  pendingSavingsReminders,
  type SavingsReminder,
} from "@/modules/savings/lib/reminders";
import { formatMoney } from "../lib/format";

function ReminderRow({
  reminder,
  currency,
  taxRate,
  onComplete,
}: {
  reminder: SavingsReminder;
  currency: string;
  taxRate: number;
  onComplete: (message: string) => void;
}) {
  const [amountBasis, setAmountBasis] = useState<"gross" | "net">("gross");
  const [amounts, setAmounts] = useState(() => ({
    gross: reminder.estimatedGross == null ? "" : String(reminder.estimatedGross),
    net: String(reminder.suggestedAmount),
  }));
  const basis = amountBasis;
  const amount = amounts[basis];
  const enteredAmount = Number(amount);
  const recordedAmount = basis === "gross"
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
          if (!amount.trim()) throw new Error("Анх бодит хэмжээг оруулна уу.");
          await completeSavingsReminder(
            reminder,
            recordedAmount,
            creditDate,
          );
          onComplete(
            `Хадгаламжид бүртгэгдсэн хүү: ${formatMoney(recordedAmount, currency, { precise: true })}.`,
          );
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : "Сахиж чадаагүй. Дахин туршаарай.",
          );
        } finally {
          setPending(false);
        }
      }}
    >
      <span className="v2-reminder-icon">
        <Landmark size={19} />
      </span>
      <div className="v2-reminder-copy">
        <div>
          <strong>Өнгөрсөн сарын хадгаламжийн хүү</strong>
          <span className="v2-reminder-period">{reminder.label}</span>
        </div>
        <p>
          {`Банкны мэдээлсэн хүүг оруулна уу. Татварын өмнөх тооцоо ${formatMoney(reminder.estimatedGross ?? 0, currency)} · тооцоолсон татвар ${formatMoney(reminder.estimatedTax ?? 0, currency)} · цэвэр хүүгийн тооцоо ${formatMoney(reminder.estimatedNet ?? 0, currency)}.`}
        </p>
      </div>
      <div className="v2-reminder-entry">
        <select
          className="v2-interest-basis"
          aria-label={`Хүүгийн дүнгийн төрөл ${reminder.label}`}
          value={amountBasis}
          onChange={(event) => setAmountBasis(event.target.value === "gross" ? "gross" : "net")}
          disabled={pending}
        >
          <option value="gross">Татварын өмнө</option>
          <option value="net">Татварын дараа</option>
        </select>
        <label className="sr-only" htmlFor={reminder.id}>
          Хүүгийн дүн ({basis === "gross" ? "татварын өмнө" : "татварын дараа"}){" "}
          {reminder.label}
        </label>
        <div className="v2-money-input">
          <span>{currency === "MNT" ? "₮" : currency}</span>
          <input
          id={reminder.id}
          type="number"
          inputMode="decimal"
          min={0}
          max={Number.MAX_SAFE_INTEGER / 100}
          step="0.01"
          required
          placeholder="0.00"
          value={amount}
          onChange={(event) => setAmounts((previous) => ({ ...previous, [basis]: event.target.value }))}
          aria-describedby={[
            `${reminder.id}-preview`,
            error ? `${reminder.id}-error` : "",
          ].filter(Boolean).join(" ") || undefined}
        />
        </div>
        <input
            type="date"
            aria-label={`Хүү орсон огноо ${reminder.label}`}
            value={creditDate}
            onChange={(event) => setCreditDate(event.target.value)}
            required
        />
        <button type="submit" disabled={pending}>
          {pending ? (
            <LoaderCircle size={15} className="animate-spin" />
          ) : (
            <Check size={15} />
          )}
          Бүртгэлд баталгаажуулж хэрэглэх
        </button>
        <p id={`${reminder.id}-preview`} className="v2-interest-preview" aria-live="polite">
          {validPreview ? (
            <>
              {basis === "gross"
                ? `${taxRate}% татвар: ${formatMoney(round2(enteredAmount - recordedAmount), currency, { precise: true })} · `
                : "Татварыг аль хэдийн хассан · "}
              Хадгаламжид нэмэх: <strong>{formatMoney(recordedAmount, currency, { precise: true })}</strong>
            </>
          ) : basis === "gross"
            ? `Татварын өмнөх дүнг оруулна уу. ${taxRate}%-ийн татварыг автоматаар хасна.`
            : "Татвар хассан дүнг оруулна уу. Оруулсан дүнг бүртгэнэ."}
        </p>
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
  const { settings, storageInfo, hydrated } = usePlannerState();
  const today = useSyncExternalStore(subscribeDate, getDate, getDate);
  const [message, setMessage] = useState("");
  const ready =
    hydrated &&
    !["boot", "loading", "conflict"].includes(storageInfo.status);
  useEffect(() => {
    if (
      ready &&
      !storageInfo.privateWorkspace &&
      storageInfo.status !== "syncing" &&
      !settings.reminderStartMonth
    )
      initializeSavingsReminders(today.slice(0, 7));
  }, [ready, settings.reminderStartMonth, today, storageInfo.status, storageInfo.privateWorkspace]);
  const reminders = ready
    ? pendingSavingsReminders(settings, new Date(`${today}T12:00:00`))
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
              : "Орон нутагт хадгалагдсан; үүлэн синхронижуулалт хүлээгдэж байна."}
          </>
        )}
      </div>
      {reminders.length > 0 && (
        <section className="v2-action-center" aria-label="Санхүүжилтийн сануулга">
          <header>
            <div>
              <Bell size={15} />
              <span>ХАДГАЛАМЖИЙН САНУУЛГА</span>
              <b>{reminders.length}</b>
            </div>
            <span>Бүртгэгдэх хүртэл энд үлдэнэ</span>
          </header>
          {reminders.map((reminder) => (
            <ReminderRow
              key={reminder.id}
              reminder={reminder}
              currency="MNT"
              taxRate={settings.taxRate}
              onComplete={setMessage}
            />
          ))}
          <footer>
            Зөвхөн аль хэдийн авсан хүүг бүртгэнэ. Энэ нь таны хадгаламжийн тэнцлийг шинэчлэнэ.
          </footer>
        </section>
      )}
    </div>
  );
}
