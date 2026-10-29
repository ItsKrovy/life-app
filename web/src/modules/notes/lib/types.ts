export const NOTE_CURRENCIES = ["MNT", "USD", "EUR", "KRW"] as const;
export type NoteCurrency = (typeof NOTE_CURRENCIES)[number];
export type NoteItem = {
  id: string;
  text: string;
  checked: boolean;
  priority: boolean;
  quantity: number | null;
  unitPrice: number | null;
  purchaseUrl: string;
};
export type Note = {
  id: string;
  title: string;
  body: string;
  currency: NoteCurrency;
  items: NoteItem[];
};
export type NotesData = { version: 1; updatedAt: string; notes: Note[] };

export function createDefaultNotesData(): NotesData {
  return { version: 1, updatedAt: "1970-01-01T00:00:00.000Z", notes: [] };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}
function optionalNumber(value: unknown, positive = false): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    (positive ? value > 0 : value >= 0)
    ? value
    : null;
}
export function normalizePurchaseUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : "";
  } catch {
    return "";
  }
}
export function normalizeNotesData(raw: unknown): NotesData {
  const data = record(raw);
  const seen = new Set<string>();
  const notes = (Array.isArray(data.notes) ? data.notes : []).flatMap(
    (value) => {
      const note = record(value);
      if (typeof note.id !== "string" || !note.id || seen.has(note.id))
        return [];
      seen.add(note.id);
      const itemIds = new Set<string>();
      const items = (Array.isArray(note.items) ? note.items : []).flatMap(
        (value) => {
          const item = record(value);
          if (
            typeof item.id !== "string" ||
            !item.id ||
            itemIds.has(item.id) ||
            typeof item.text !== "string"
          )
            return [];
          itemIds.add(item.id);
          return [
            {
              id: item.id,
              text: item.text,
              checked: item.checked === true,
              priority: item.priority === true,
              quantity: optionalNumber(item.quantity, true),
              unitPrice: optionalNumber(item.unitPrice),
              purchaseUrl: normalizePurchaseUrl(item.purchaseUrl),
            },
          ];
        },
      );
      return [
        {
          id: note.id,
          title: typeof note.title === "string" ? note.title : "",
          body: typeof note.body === "string" ? note.body : "",
          items,
          currency: NOTE_CURRENCIES.includes(note.currency as NoteCurrency)
            ? (note.currency as NoteCurrency)
            : ("MNT" as const),
        },
      ];
    },
  );
  return {
    version: 1,
    updatedAt:
      typeof data.updatedAt === "string" &&
      Number.isFinite(Date.parse(data.updatedAt))
        ? data.updatedAt
        : createDefaultNotesData().updatedAt,
    notes,
  };
}

/** Priority items are alphabetical; other rows retain their order, with checked rows last. */
export function sortNoteItems(items: NoteItem[]): NoteItem[] {
  return [...items].sort((a, b) => {
    if (a.checked !== b.checked) return a.checked ? 1 : -1;
    if (a.checked) return 0;
    if (a.priority !== b.priority) return a.priority ? -1 : 1;
    return a.priority
      ? a.text.trim().localeCompare(b.text.trim(), undefined, { sensitivity: "base" })
      : 0;
  });
}

/** An omitted quantity means one. An omitted price is unknown, not zero. */
export function itemTotal(item: NoteItem): number | null {
  if (item.unitPrice === null) return null;
  const total = (item.quantity ?? 1) * item.unitPrice;
  return Number.isFinite(total) ? total : null;
}
export function noteTotals(note: Note) {
  return note.items.reduce(
    (totals, item) => {
      const total = itemTotal(item);
      if (total !== null) {
        totals.priced++;
        totals.total += total;
        if (!item.checked) totals.remaining += total;
      }
      return totals;
    },
    { priced: 0, total: 0, remaining: 0 },
  );
}
export function formatNoteMoney(value: number, currency: NoteCurrency) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

/** Move only this note, preserving the latest content and other notes' order. */
export function moveNoteBefore(notes: Note[], id: string, beforeId: string | null): Note[] {
  const from = notes.findIndex((note) => note.id === id);
  if (from < 0 || id === beforeId) return notes;
  if (beforeId !== null && !notes.some((note) => note.id === beforeId)) return notes;
  const next = notes.filter((note) => note.id !== id);
  const to = beforeId === null ? next.length : next.findIndex((note) => note.id === beforeId);
  next.splice(to, 0, notes[from]);
  return next.every((note, index) => note === notes[index]) ? notes : next;
}
