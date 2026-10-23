import { useId, useState, useSyncExternalStore } from "react";
import { ChevronDown, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react";
import { DataBoundary } from "@/components/ui/data-loading";
import { notesStore, updateNote } from "./lib/store";
import {
  NOTE_CURRENCIES,
  formatNoteMoney,
  itemTotal,
  noteTotals,
  normalizePurchaseUrl,
  type Note,
  type NoteCurrency,
  type NoteItem,
} from "./lib/types";

const field =
  "w-full min-w-0 rounded-xl border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const quietButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50";

export function NotesPage() {
  const data = useSyncExternalStore(
    notesStore.subscribe,
    notesStore.get,
    notesStore.getServer,
  );
  const storage = useSyncExternalStore(
    notesStore.subscribeStorage,
    notesStore.getStorage,
    notesStore.getServerStorage,
  );
  const [createdId, setCreatedId] = useState<string | null>(null);
  const locked = storage.status === "conflict";
  function addNote() {
    const id = crypto.randomUUID();
    notesStore.set((current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      notes: [
        { id, title: "", body: "", currency: "MNT", items: [] },
        ...current.notes,
      ],
    }));
    setCreatedId(id);
  }
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="life-page-header">
        <div>
          <p className="v2-eyebrow">A LITTLE SPACE TO THINK</p>
          <h1>Notes</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Plans, things to buy, or just a thought. Add details only when you
            need them.
          </p>
        </div>
      </header>
      <DataBoundary source={notesStore} label="Loading notes…">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            className="v2-primary-button"
            disabled={locked}
            onClick={addNote}
          >
            <Plus size={17} />
            New note
          </button>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span role="status">
              {storage.status === "synced"
                ? "All notes synced"
                : storage.status === "syncing"
                  ? "Saving…"
                  : locked
                    ? "Choose which copy to keep before editing."
                    : storage.error
                      ? "Saved on this device · sync unavailable."
                      : "Changes save automatically on this device."}
            </span>
            <button
              className="underline underline-offset-4"
              onClick={() => void notesStore.refresh()}
            >
              Retry sync
            </button>
          </div>
        </div>
        {data.notes.length === 0 ? (
          <section className="life-surface flex flex-col items-center gap-3 px-6 py-14 text-center">
            <NotebookPen className="text-amber-500" size={32} />
            <h2 className="text-xl font-semibold">Get it out of your head.</h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              Write a note or make a checklist. Quantities and prices are always
              optional.
            </p>
            <button
              className={`${quietButton} mt-2`}
              disabled={locked}
              onClick={addNote}
            >
              Write your first note
            </button>
          </section>
        ) : (
          <div className="space-y-5">
            {data.notes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                locked={locked}
                focusTitle={note.id === createdId}
              />
            ))}
          </div>
        )}
      </DataBoundary>
    </div>
  );
}

function NoteCard({
  note,
  locked,
  focusTitle,
}: {
  note: Note;
  locked: boolean;
  focusTitle: boolean;
}) {
  const [open, setOpen] = useState(true);
  const contentId = useId();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const totals = noteTotals(note);
  const done = note.items.filter((item) => item.checked).length;
  const name = note.title.trim() || "Untitled note";
  return (
    <section aria-label={name} className="life-surface min-w-0 p-4 sm:p-6">
      <div className="flex items-start gap-2">
        <button
          type="button"
          className={`${quietButton} shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
          aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`transition-transform motion-reduce:transition-none ${open ? "" : "-rotate-90"}`}
          />
        </button>
        <fieldset
          disabled={locked}
          className="flex min-w-0 flex-1 items-start gap-2"
        >
          <legend className="sr-only">{name}</legend>
          <input
            aria-label="Note title"
            placeholder="Untitled note"
            autoFocus={focusTitle}
            value={note.title}
            className={`${field} border-transparent bg-transparent text-lg font-semibold`}
            onChange={(e) =>
              updateNote(note.id, (current) => ({
                ...current,
                title: e.target.value,
              }))
            }
          />
          <button
            className={quietButton}
            aria-label={`Delete ${name}`}
            onClick={() => {
              setOpen(true);
              setDeleting(true);
            }}
          >
            <Trash2 size={16} />
          </button>
        </fieldset>
      </div>
      <fieldset
        id={contentId}
        disabled={locked}
        hidden={!open}
        className="mt-4 min-w-0 space-y-4"
      >
        <legend className="sr-only">{name} details</legend>
        {deleting && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-3 text-sm">
            <span>Delete this note and its items?</span>
            <button
              className="text-destructive underline"
              onClick={() =>
                notesStore.set((current) => ({
                  ...current,
                  updatedAt: new Date().toISOString(),
                  notes: current.notes.filter((value) => value.id !== note.id),
                }))
              }
            >
              Delete note
            </button>
            <button className="underline" onClick={() => setDeleting(false)}>
              Keep note
            </button>
          </div>
        )}
        <textarea
          aria-label="Note text"
          placeholder="Write anything…"
          rows={3}
          value={note.body}
          className={`${field} resize-y leading-relaxed`}
          onChange={(e) =>
            updateNote(note.id, (current) => ({
              ...current,
              body: e.target.value,
            }))
          }
        />
        {note.items.length > 0 && (
          <ul className="divide-y">
            {note.items.map((item) => (
              <li key={item.id} className="py-3">
                {editing === item.id ? (
                  <ItemForm
                    item={item}
                    currency={note.currency}
                    onCancel={() => setEditing(null)}
                    onSave={(value) => {
                      updateNote(note.id, (current) => ({
                        ...current,
                        items: current.items.map((row) =>
                          row.id === item.id ? { ...row, ...value } : row,
                        ),
                      }));
                      setEditing(null);
                    }}
                  />
                ) : (
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Mark ${item.text} ${item.checked ? "incomplete" : "complete"}`}
                      checked={item.checked}
                      className="mt-1 size-5 shrink-0 accent-amber-500"
                      onChange={(e) =>
                        updateNote(note.id, (current) => ({
                          ...current,
                          items: current.items.map((row) =>
                            row.id === item.id
                              ? { ...row, checked: e.target.checked }
                              : row,
                          ),
                        }))
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`break-words text-sm ${item.checked ? "text-muted-foreground line-through" : ""}`}
                      >
                        {item.text}
                      </p>
                      {(item.quantity !== null || item.unitPrice !== null) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.unitPrice === null
                            ? `Qty ${item.quantity}`
                            : `${item.quantity ?? 1} × ${formatNoteMoney(item.unitPrice, note.currency)} = ${itemTotal(item) === null ? "—" : formatNoteMoney(itemTotal(item)!, note.currency)}`}
                        </p>
                      )}
                      {item.purchaseUrl && (
                        <a
                          href={item.purchaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open purchase link for ${item.text}`}
                          className="mt-2 inline-block text-xs underline underline-offset-4"
                        >
                          Open purchase link
                        </a>
                      )}
                    </div>
                    <button
                      className={quietButton}
                      aria-label={`Edit ${item.text}`}
                      onClick={() => setEditing(item.id)}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      className={quietButton}
                      aria-label={`Remove ${item.text}`}
                      onClick={() =>
                        updateNote(note.id, (current) => ({
                          ...current,
                          items: current.items.filter(
                            (row) => row.id !== item.id,
                          ),
                        }))
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {adding ? (
          <ItemForm
            currency={note.currency}
            onCancel={() => setAdding(false)}
            onSave={(value) => {
              updateNote(note.id, (current) => ({
                ...current,
                items: [
                  ...current.items,
                  { ...value, id: crypto.randomUUID(), checked: false },
                ],
              }));
              setAdding(false);
            }}
          />
        ) : (
          <button className={quietButton} onClick={() => setAdding(true)}>
            <Plus size={15} />
            Add checklist item
          </button>
        )}
        {note.items.length > 0 && (
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs text-muted-foreground">
            <span>
              {done} of {note.items.length} checked
            </span>
            <label className="flex items-center gap-2">
              Currency
              <select
                className="rounded-lg border bg-background p-2"
                value={note.currency}
                onChange={(e) =>
                  updateNote(note.id, (current) => ({
                    ...current,
                    currency: e.target.value as NoteCurrency,
                  }))
                }
              >
                {NOTE_CURRENCIES.map((currency) => (
                  <option key={currency}>{currency}</option>
                ))}
              </select>
            </label>
            {totals.priced > 0 && (
              <div className="space-y-1 text-right">
                <p className="font-medium text-foreground">
                  Estimated total:{" "}
                  {formatNoteMoney(totals.total, note.currency)}
                </p>
                <p>
                  Unchecked: {formatNoteMoney(totals.remaining, note.currency)}{" "}
                  · {totals.priced} priced{" "}
                  {totals.priced === 1 ? "item" : "items"}
                </p>
              </div>
            )}
          </footer>
        )}
      </fieldset>
    </section>
  );
}

function ItemForm({
  item,
  currency,
  onSave,
  onCancel,
}: {
  item?: NoteItem;
  currency: NoteCurrency;
  onSave: (
    value: Pick<NoteItem, "text" | "quantity" | "unitPrice" | "purchaseUrl">,
  ) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(item?.text ?? "");
  const [quantity, setQuantity] = useState(item?.quantity?.toString() ?? "");
  const [price, setPrice] = useState(item?.unitPrice?.toString() ?? "");
  const [link, setLink] = useState(item?.purchaseUrl ?? "");
  const [error, setError] = useState("");
  return (
    <form
      className="space-y-3 rounded-xl border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const qty = quantity.trim() === "" ? null : Number(quantity);
        const unitPrice = price.trim() === "" ? null : Number(price);
        if (
          !text.trim() ||
          (qty !== null && (!Number.isFinite(qty) || qty <= 0)) ||
          (unitPrice !== null &&
            (!Number.isFinite(unitPrice) || unitPrice < 0)) ||
          !Number.isFinite((qty ?? 1) * (unitPrice ?? 0))
        ) {
          setError(
            "Add an item name, a quantity above zero, and a price of zero or more. Numbers are optional.",
          );
          return;
        }
        const purchaseUrl = normalizePurchaseUrl(link);
        if (link.trim() && !purchaseUrl) {
          setError(
            "Enter a valid purchase link starting with https:// or http://.",
          );
          return;
        }
        onSave({ text: text.trim(), quantity: qty, unitPrice, purchaseUrl });
      }}
    >
      <label className="block space-y-1 text-xs">
        Item
        <input
          autoFocus
          className={field}
          placeholder="Something to do or buy"
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1 text-xs">
          Quantity (optional)
          <input
            className={field}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </label>
        <label className="block space-y-1 text-xs">
          Unit price ({currency}, optional)
          <input
            className={field}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="Unknown"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs">
        Purchase link (optional)
        <input
          className={field}
          type="url"
          inputMode="url"
          placeholder="https://…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="v2-primary-button">
          {item ? "Save item" : "Add item"}
        </button>
        <button type="button" className={quietButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
