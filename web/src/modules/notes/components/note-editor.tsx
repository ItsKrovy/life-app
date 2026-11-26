import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { notesStore, updateNote } from "../lib/store";
import {
  NOTE_CURRENCIES,
  formatNoteMoney,
  itemTotal,
  noteTotals,
  normalizePurchaseUrl,
  sortNoteItems,
  type Note,
  type NoteCurrency,
  type NoteItem,
} from "../lib/types";

const field =
  "w-full min-w-0 rounded-xl border bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const quietButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50";

export function NoteEditor({
  note,
  locked,
  onDelete,
}: {
  note: Note;
  locked: boolean;
  onDelete: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const totals = noteTotals(note);
  const done = note.items.filter((item) => item.checked).length;
  const name = note.title.trim() || "Untitled note";
  return (
    <section aria-label={name} className="life-surface min-w-0 p-4 sm:p-6">
      <fieldset disabled={locked} className="min-w-0 space-y-5">
        <legend className="sr-only">{name}</legend>
        <div className="flex items-start gap-2">
          <input
            aria-label="Note title"
            placeholder="Untitled note"
            autoFocus={!note.title && !note.body && note.items.length === 0}
            value={note.title}
            className={cn(field, "border-transparent bg-transparent text-2xl font-semibold")}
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
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={16} />
          </button>
        </div>
        {deleting && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-3 text-sm">
            <span>Delete this note and its items?</span>
            <button
              className="text-destructive underline"
              onClick={() => {
                const next = notesStore.set((current) => ({
                  ...current,
                  updatedAt: new Date().toISOString(),
                  notes: current.notes.filter((value) => value.id !== note.id),
                }));
                if (!next.notes.some((value) => value.id === note.id)) onDelete();
              }}
            >
              Delete note
            </button>
            <button className="underline" onClick={() => setDeleting(false)}>
              Keep note
            </button>
          </div>
        )}
        {adding ? (
          <ItemForm
            currency={note.currency}
            onCancel={() => setAdding(false)}
            onSave={(value) => {
              const saved = updateNote(note.id, (current) => ({
                ...current,
                items: [
                  ...current.items,
                  { ...value, id: crypto.randomUUID(), checked: false },
                ],
              }));
              if (saved) setAdding(false);
            }}
          />
        ) : (
          <button className={quietButton} onClick={() => setAdding(true)}>
            <Plus size={15} />
            Add checklist item
          </button>
        )}
        <textarea
          aria-label="Note text"
          placeholder="Write anything…"
          rows={8}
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
          <ul aria-label="Checklist items" className="divide-y">
            {sortNoteItems(note.items).map((item) => (
              <li key={item.id} className="py-3">
                {editing === item.id ? (
                  <ItemForm
                    item={item}
                    currency={note.currency}
                    onCancel={() => setEditing(null)}
                    onSave={(value) => {
                      const saved = updateNote(note.id, (current) => ({
                        ...current,
                        items: current.items.map((row) =>
                          row.id === item.id ? { ...row, ...value } : row,
                        ),
                      }));
                      if (saved) setEditing(null);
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
                      <label
                        className={cn(
                          "mt-1 flex min-h-10 w-fit cursor-pointer items-center gap-2 text-xs",
                          item.priority ? "font-medium text-amber-600 dark:text-amber-400" : "text-muted-foreground",
                        )}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Priority for ${item.text}`}
                          checked={item.priority}
                          className="size-4 accent-amber-500"
                          onChange={(e) =>
                            updateNote(note.id, (current) => ({
                              ...current,
                              items: current.items.map((row) =>
                                row.id === item.id
                                  ? { ...row, priority: e.target.checked }
                                  : row,
                              ),
                            }))
                          }
                        />
                        Priority
                      </label>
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
    value: Pick<NoteItem, "text" | "quantity" | "unitPrice" | "purchaseUrl" | "priority">,
  ) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(item?.text ?? "");
  const [quantity, setQuantity] = useState(item?.quantity?.toString() ?? "");
  const [price, setPrice] = useState(item?.unitPrice?.toString() ?? "");
  const [link, setLink] = useState(item?.purchaseUrl ?? "");
  const [priority, setPriority] = useState(item?.priority ?? false);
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
        onSave({ text: text.trim(), quantity: qty, unitPrice, purchaseUrl, priority });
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
      <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={priority}
          className="size-4 accent-amber-500"
          onChange={(e) => setPriority(e.target.checked)}
        />
        Priority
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
