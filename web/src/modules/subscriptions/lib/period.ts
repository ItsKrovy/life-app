import type { Bill, Category, ServiceWindow } from "./types";
import { validDate } from "./types";

const MONTHS = Array.from({ length: 12 }, (_, index) => `${index + 1}-р сарын`);

export function suggestedServiceWindow(category: Category): ServiceWindow {
  if (category === "Utilities" || category === "Internet & phone") return { kind: "previous-calendar" };
  if (category === "Home") return { kind: "calendar" };
  return { kind: "prepaid" };
}

export function serviceWindowChoices(frequency: Bill["frequency"]) {
  const unit = frequency === "yearly" ? "жил" : "сар";
  return [
    { kind: "", label: "Үйлчилгээний хугацаагүй" },
    { kind: "prepaid", label: "Төлөх өдрөөс эхэлнэ" },
    { kind: "postpaid", label: "Төлөх өдрийн өмнөх өдөр дуусна" },
    { kind: "calendar", label: `Төлөх ${unit}` },
    { kind: "previous-calendar", label: `Өмнөх ${unit}` },
    { kind: "custom", label: "Хугацааг өөрөө сонгох" },
  ] as const;
}

export function serviceWindowHint(window: ServiceWindow | undefined, frequency: Bill["frequency"]): string {
  if (!window) return "Төлбөр ямар хугацааны үйлчилгээг хамрахыг энд сонгоно. Мөнгийг төлөх огноогоор нөөцөлнө.";
  if (window.kind === "prepaid") return "Энэ төлбөр төлөх өдрөөс эхлэх дараагийн мөчлөгийг хамарна.";
  if (window.kind === "postpaid") return "Энэ төлбөр төлөх өдрийн өмнөх өдөр дуусах мөчлөгийг хамарна.";
  const unit = frequency === "yearly" ? "жилийг" : "сарыг";
  if (window.kind === "calendar") return `Энэ төлбөр төлөх огноо багтсан ${unit} бүтнээр нь хамарна.`;
  if (window.kind === "previous-calendar") return `Энэ төлбөр төлөх огнооны өмнөх ${unit} бүтнээр нь хамарна.`;
  return "Энэ хугацаа одоогийн төлбөрт хамаарна. Дараагийн мөчлөгт сарын ижил өдрүүдээр давтагдана.";
}

export function serviceWindowError(window: ServiceWindow | undefined): string | null {
  if (!window || window.kind !== "custom") return null;
  if (!validDate(window.start) || !validDate(window.end)) return "Үйлчилгээний эхлэх, дуусах огноог оруулна уу.";
  if (window.start > window.end) return "Үйлчилгээний эхлэх огноо дуусах огнооноос хойш байна.";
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
  return ys === ye ? `${ys} оны ${left} – ${right}` : `${ys} оны ${left} – ${ye} оны ${right}`;
}
