import type { Bill, Category, ServiceWindow } from "./types";
import { validDate } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function suggestedServiceWindow(category: Category): ServiceWindow {
  if (category === "Utilities" || category === "Internet & phone") return { kind: "previous-calendar" };
  if (category === "Home") return { kind: "calendar" };
  return { kind: "prepaid" };
}

export function serviceWindowChoices(frequency: Bill["frequency"]) {
  const unit = frequency === "yearly" ? "year" : "month";
  return [
    { kind: "", label: "No service period" },
    { kind: "prepaid", label: "Starts on the due date" },
    { kind: "postpaid", label: "Ends the day before the due date" },
    { kind: "calendar", label: `Calendar ${unit} of the due date` },
    { kind: "previous-calendar", label: `Previous calendar ${unit}` },
    { kind: "custom", label: "Custom dates" },
  ] as const;
}

export function serviceWindowHint(window: ServiceWindow | undefined, frequency: Bill["frequency"]): string {
  if (!window) return "Add one when a commitment should say what the payment buys. Held money still follows the due date.";
  if (window.kind === "prepaid") return "This payment buys the next cycle, starting on the due date.";
  if (window.kind === "postpaid") return "This payment covers the cycle that ends the day before it’s due.";
  if (window.kind === "calendar") {
    return frequency === "yearly"
      ? "This payment covers the calendar year of the due date."
      : "This payment covers the calendar month of the due date.";
  }
  if (window.kind === "previous-calendar") {
    return frequency === "yearly"
      ? "This payment covers the calendar year before the due date."
      : "This payment covers the calendar month before the due date.";
  }
  return "These dates describe this payment. The same days of the month repeat on the next cycle.";
}

export function serviceWindowError(window: ServiceWindow | undefined): string | null {
  if (!window || window.kind !== "custom") return null;
  if (!validDate(window.start) || !validDate(window.end)) return "Enter the start and end of this service period.";
  if (window.start > window.end) return "The service period starts after it ends.";
  return null;
}

export function shiftMonth(iso: string, months: number, anchorDay: number): string {
  const [year, month] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(anchorDay, lastDay));
  return target.toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function cycleMonths(frequency: Bill["frequency"]): number {
  return frequency === "yearly" ? 12 : 1;
}

export function servicePeriod(bill: Bill): { start: string; end: string } | null {
  const window = bill.serviceWindow;
  if (!window || !validDate(bill.nextDue)) return null;
  const step = cycleMonths(bill.frequency);
  if (window.kind === "prepaid") {
    const start = bill.nextDue;
    const end = addDays(shiftMonth(start, step, bill.anchorDay), -1);
    return start <= end ? { start, end } : null;
  }
  if (window.kind === "postpaid") {
    const start = shiftMonth(bill.nextDue, -step, bill.anchorDay);
    const end = addDays(bill.nextDue, -1);
    return start <= end ? { start, end } : null;
  }
  if (window.kind === "calendar" || window.kind === "previous-calendar") {
    const [year, month] = bill.nextDue.split("-").map(Number);
    const offset = window.kind === "previous-calendar" ? -1 : 0;
    if (bill.frequency === "yearly") {
      const y = year + offset;
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    }
    const cursor = new Date(Date.UTC(year, month - 1 + offset, 1));
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return {
      start: `${y}-${String(m + 1).padStart(2, "0")}-01`,
      end: `${y}-${String(m + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`,
    };
  }
  if (window.kind !== "custom") return null;
  if (!validDate(window.start) || !validDate(window.end) || window.start > window.end) return null;
  return { start: window.start, end: window.end };
}

export function advanceServiceWindow(bill: Bill): ServiceWindow | undefined {
  const window = bill.serviceWindow;
  if (!window || window.kind !== "custom") return window;
  const step = cycleMonths(bill.frequency);
  return {
    kind: "custom",
    start: shiftMonth(window.start, step, window.startDay),
    end: shiftMonth(window.end, step, window.endDay),
    startDay: window.startDay,
    endDay: window.endDay,
  };
}

export function formatPeriod(start: string, end: string): string {
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  if (!MONTHS[ms - 1] || !MONTHS[me - 1]) return `${start} – ${end}`;
  const left = `${MONTHS[ms - 1]} ${ds}`;
  const right = `${MONTHS[me - 1]} ${de}`;
  return ys === ye ? `${left} – ${right}, ${ys}` : `${left}, ${ys} – ${right}, ${ye}`;
}
