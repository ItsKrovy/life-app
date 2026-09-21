import {
  customType,
  numeric,
  primaryKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** One JSON document per module path (replaces Vercel Blob JSON). */
export const documents = pgTable("documents", {
  pathname: text("pathname").primaryKey(),
  payload: jsonb("payload").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow(),
});

/** Binary uploads (exports, snapshots, statements). */
export const files = pgTable("files", {
  pathname: text("pathname").primaryKey(),
  content: bytea("content").notNull(),
  contentType: text("content_type")
    .notNull()
    .default("application/octet-stream"),
  size: integer("size").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow(),
});

export const exchangeRates = pgTable(
  "exchange_rates",
  {
    baseCurrency: text("base_currency").notNull(),
    quoteCurrency: text("quote_currency").notNull(),
    rate: numeric("rate").notNull(),
    rateType: text("rate_type").notNull(),
    provider: text("provider").notNull(),
    rateDate: text("rate_date").notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.baseCurrency,
        table.quoteCurrency,
        table.rateType,
        table.provider,
        table.rateDate,
      ],
    }),
  ],
);
