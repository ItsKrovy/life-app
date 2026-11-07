import { currencies } from "@/lib/fx/types";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { billAmount } from "./lib/calc";
import { serviceWindowError, suggestedServiceWindow } from "./lib/period";
import { categories, validDate, type Bill, type Category, type ServiceWindow } from "./lib/types";
import { ServicePeriodFields } from "./service-period-fields";

const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function BillEditor({
  bill,
  isNew,
  onSave,
  onDelete,
  otherElectricityCodes = [],
}: {
  bill: Bill;
  isNew: boolean;
  onSave: (bill: Bill) => void;
  onDelete: () => void;
  otherElectricityCodes?: string[];
}) {
  const [frequency, setFrequency] = useState(bill.frequency);
  const [nextDue, setNextDue] = useState(bill.nextDue);
  const [category, setCategory] = useState(bill.category);
  const [essential, setEssential] = useState(bill.essential === true);
  const [serviceWindow, setServiceWindow] = useState(bill.serviceWindow);
  const [periodTouched, setPeriodTouched] = useState(false);
  const [periodError, setPeriodError] = useState("");
  const [smsError, setSmsError] = useState("");
  const anchorDay = nextDue === bill.nextDue ? bill.anchorDay : Number(nextDue.slice(8));
  function changeWindow(next: ServiceWindow | undefined) {
    setPeriodTouched(true);
    setServiceWindow(next);
    setPeriodError("");
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = serviceWindowError(serviceWindow);
    if (error) {
      setPeriodError(error);
      return;
    }
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name")).trim();
    const amount = Number(values.get("amount"));
    if (!name || !Number.isFinite(amount) || amount < 0 || !validDate(nextDue)) return;
    const electricityAccountCode = String(values.get("electricityAccountCode") ?? "").trim();
    const currency = String(values.get("currency"));
    if (electricityAccountCode && (currency !== "MNT" || frequency !== "monthly")) {
      setSmsError("Electricity SMS needs a monthly bill in MNT.");
      return;
    }
    if (electricityAccountCode && otherElectricityCodes.includes(electricityAccountCode)) {
      setSmsError("This electricity account code is already linked to another bill.");
      return;
    }
    const next: Bill = {
      ...bill,
      name,
      amount,
      currency,
      conversion: undefined,
      nextDue,
      anchorDay,
      category,
      frequency,
      autopay: values.get("autopay") === "on",
      essential,
      remarks: String(values.get("remarks") ?? "").trim(),
      electricityAccountCode: electricityAccountCode || undefined,
      electricityReading: electricityAccountCode === bill.electricityAccountCode ? bill.electricityReading : undefined,
      notes: String(values.get("notes")).trim(),
      coverFromLeftoverDue: nextDue === bill.nextDue ? bill.coverFromLeftoverDue : undefined,
    };
    if (serviceWindow) next.serviceWindow = serviceWindow;
    else delete next.serviceWindow;
    onSave(next);
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span>Name</span>
        <input autoFocus className={field} name="name" required maxLength={100} defaultValue={bill.name} placeholder="e.g. Electricity" />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Currency · estimates in MNT</span>
        <select name="currency" className={field} defaultValue={bill.currency ?? "MNT"}>
          {currencies.map((currency) => <option key={currency}>{currency}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          <span>Original amount</span>
          <input className={field} name="amount" type="number" min="0" step="0.01" required defaultValue={bill.amount || ""} />
        </label>
        <label className="space-y-1 text-sm">
          <span>Repeats</span>
          <select className={field} name="frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as Bill["frequency"])}>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span>Next unpaid due date</span>
        <input className={field} name="nextDue" type="date" required min="1900-01-01" max="9998-12-31" value={nextDue} onChange={(event) => setNextDue(event.target.value)} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Category</span>
        <select
          className={field}
          name="category"
          value={category}
          onChange={(event) => {
            const next = event.target.value as Category;
            setCategory(next);
            if (isNew && !periodTouched) setServiceWindow(suggestedServiceWindow(next));
          }}
        >
          {categories.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <ServicePeriodFields
        frequency={frequency}
        nextDue={nextDue}
        anchorDay={Number.isInteger(anchorDay) ? anchorDay : bill.anchorDay}
        serviceWindow={serviceWindow}
        onChange={changeWindow}
      />
      {periodError && <p className="text-xs text-rose-400" role="alert">{periodError}</p>}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={essential}
          onChange={(event) => setEssential(event.target.checked)}
        />
        <span>
          Essential bill
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Held from your balance, like a payday keep. A charge draws that fund and stays out of the daily spending limit. Entertainment bills stay off so they count toward the limit.
          </span>
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="autopay" defaultChecked={bill.autopay} />
        Autopay is set up with the provider
      </label>
      <label className="block space-y-1 text-sm">
        <span>Remarks (optional)</span>
        <input className={field} name="remarks" maxLength={1000} defaultValue={bill.remarks ?? ""} placeholder="e.g. MONPAPOS" />
        <span className="block text-xs text-muted-foreground">
          Automatically mark paid when an expense SMS contains this text in its remarks, ignoring letter case. If several bills match, the closest MNT amount wins.
        </span>
      </label>
      <label className="block space-y-1 text-sm">
        <span>Electricity account code (optional)</span>
        <input className={field} name="electricityAccountCode" inputMode="numeric" pattern="[0-9]{1,20}" maxLength={20} defaultValue={bill.electricityAccountCode ?? ""} placeholder="e.g. 2162264" aria-describedby="electricity-code-help" />
        <span id="electricity-code-help" className="block text-xs text-muted-foreground">
          Replies from 137004 update this monthly MNT bill. No outstanding balance keeps your estimate; a balance inquiry never marks it paid.
        </span>
      </label>
      {smsError && <p className="text-xs text-rose-400" role="alert">{smsError}</p>}
      <label className="block space-y-1 text-sm">
        <span>Notes (optional)</span>
        <textarea className={field} name="notes" maxLength={1000} defaultValue={bill.notes} placeholder="Account reference or payment instructions" />
      </label>
      <div className="flex justify-between gap-2">
        {!isNew && (
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (window.confirm(`Delete ${bill.name}? Payment history will be kept${bill.coverFromLeftoverDue === bill.nextDue ? " and its leftover reservation will be released" : ""}.`)) onDelete();
            }}
          >
            Delete bill
          </Button>
        )}
        <Button type="submit" className="ml-auto">Save bill</Button>
      </div>
    </form>
  );
}

export function PaymentRecorder({
  bill,
  today,
  onConfirm,
}: {
  bill: Bill;
  today: string;
  onConfirm: (amount: number, paidOn: string, serviceWindow: ServiceWindow | null) => void;
}) {
  const [serviceWindow, setServiceWindow] = useState(bill.serviceWindow);
  const [periodError, setPeriodError] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const error = serviceWindowError(serviceWindow);
        if (error) {
          setPeriodError(error);
          return;
        }
        const values = new FormData(event.currentTarget);
        const amount = Number(values.get("amount"));
        const paidOn = String(values.get("paidOn"));
        if (!Number.isFinite(amount) || amount < 0 || !validDate(paidOn) || paidOn > today) return;
        onConfirm(amount, paidOn, serviceWindow ?? null);
      }}
    >
      <ServicePeriodFields
        frequency={bill.frequency}
        nextDue={bill.nextDue}
        anchorDay={bill.anchorDay}
        serviceWindow={serviceWindow}
        onChange={(next) => {
          setServiceWindow(next);
          setPeriodError("");
        }}
      />
      {periodError && <p className="text-xs text-rose-400" role="alert">{periodError}</p>}
      <label className="block space-y-1 text-sm">
        <span>Actual amount (₮)</span>
        <input
          className={field}
          name="amount"
          type="number"
          min="0"
          step="0.01"
          required
          defaultValue={Number.isFinite(billAmount(bill)) ? billAmount(bill) : ""}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Paid on</span>
        <input className={field} name="paidOn" type="date" min="1900-01-01" max={today} required defaultValue={today} />
      </label>
      <Button type="submit" className="w-full">Confirm payment</Button>
    </form>
  );
}
