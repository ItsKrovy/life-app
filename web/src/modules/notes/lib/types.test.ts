import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultNotesData,
  itemTotal,
  normalizeNotesData,
  noteTotals,
  normalizePurchaseUrl,
  type Note,
  type NoteItem,
} from "./types";

const item = (value: Partial<NoteItem>): NoteItem => ({
  id: "row",
  text: "Thing",
  checked: false,
  quantity: null,
  unitPrice: null,
  purchaseUrl: "",
  ...value,
});

test("notes distinguish unknown prices, free items, fractional quantities and checked totals", () => {
  assert.equal(itemTotal(item({ quantity: 3 })), null);
  assert.equal(itemTotal(item({ unitPrice: 0 })), 0);
  assert.equal(itemTotal(item({ unitPrice: 1500 })), 1500);
  assert.equal(itemTotal(item({ quantity: 2.5, unitPrice: 1200 })), 3000);
  const note: Note = {
    id: "note",
    title: "Weekend",
    body: "Remember the receipt",
    currency: "MNT",
    items: [
      item({ unitPrice: 1500 }),
      item({ quantity: 2, unitPrice: 2000, checked: true }),
      item({ quantity: 10 }),
      item({ unitPrice: 0 }),
    ],
  };
  assert.deepEqual(noteTotals(note), {
    total: 5500,
    remaining: 1500,
    priced: 3,
  });
});

test("normalization keeps plain notes and strips invalid rows and numeric data without inventing prices", () => {
  assert.deepEqual(normalizeNotesData(null), createDefaultNotesData());
  const data = normalizeNotesData({
    updatedAt: "invalid",
    notes: [
      null,
      {
        id: "a",
        title: "A",
        body: "A thought",
        currency: "bad",
        items: [
          item({ id: "valid", quantity: 2, unitPrice: 300 }),
          {
            id: "invalid",
            text: "Invalid numbers",
            checked: "false",
            quantity: -3,
            unitPrice: Infinity,
          },
          item({ id: "valid" }),
          { text: "missing id" },
        ],
      },
      { id: "a" },
      { id: "b", body: "Only a note" },
    ],
  });
  assert.equal(data.notes.length, 2);
  assert.equal(data.notes[0].currency, "MNT");
  assert.equal(data.notes[0].items.length, 2);
  assert.deepEqual(data.notes[0].items[1], {
    id: "invalid",
    text: "Invalid numbers",
    checked: false,
    quantity: null,
    unitPrice: null,
    purchaseUrl: "",
  });
  assert.equal(data.notes[1].body, "Only a note");
  assert.deepEqual(data.notes[1].items, []);
  assert.equal(
    itemTotal(
      item({ quantity: Number.MAX_VALUE, unitPrice: Number.MAX_VALUE }),
    ),
    null,
  );
});

test("purchase links accept web URLs, reject unsafe protocols and support old checklist items", () => {
  assert.equal(
    normalizePurchaseUrl(" https://shop.example/item?id=42 "),
    "https://shop.example/item?id=42",
  );
  for (const value of [
    undefined,
    null,
    "",
    "not a url",
    "javascript:alert(1)",
    "data:text/html,test",
    "file:///tmp/item",
    "ftp://shop.example/item",
  ]) {
    assert.equal(normalizePurchaseUrl(value), "");
  }
  const data = normalizeNotesData({
    notes: [
      {
        id: "note",
        items: [
          { id: "old", text: "Existing item" },
          {
            id: "linked",
            text: "Linked item",
            purchaseUrl: "https://shop.example/item",
          },
          {
            id: "unsafe",
            text: "Unsafe item",
            purchaseUrl: "javascript:alert(1)",
          },
        ],
      },
    ],
  });
  assert.deepEqual(
    data.notes[0].items.map((item) => item.purchaseUrl),
    ["", "https://shop.example/item", ""],
  );
});
