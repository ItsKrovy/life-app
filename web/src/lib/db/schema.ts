import {
  bigint,
  customType,
  numeric,
  primaryKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  index,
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

/** Immutable replicas are separate from legacy documents; staging never updates live rows. */
export const documentReplicas = pgTable("document_replicas", {
  key: text("key").primaryKey(),
  snapshot: jsonb("snapshot").notNull(),
});
export const documentStorageControl = pgTable("document_storage_control", {
  id: integer("id").primaryKey(),
  mode: text("mode").notNull().default("legacy"),
});

export const desktopReleaseNotifications = pgTable("desktop_release_notifications", {
  channel: text("channel").primaryKey(),
  runNumber: bigint("run_number", { mode: "number" }).notNull(),
  version: text("version").notNull(),
});

/** Private delivery state, never synchronized to module documents or Pusher. */
export const financeReportRuns = pgTable("finance_report_runs", {
  id: text("id").primaryKey(),
  recipient: text("recipient").notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  revision: integer("revision").notNull(),
  kind: text("kind").notNull(),
  deliveryStatus: text("delivery_status").notNull().default("pending"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  payload: jsonb("payload").notNull(),
}, t => [unique().on(t.recipient, t.dedupeKey, t.revision)]);
export const financeReportDispatchState = pgTable("finance_report_dispatch_state", {
  recipient: text("recipient").primaryKey(), weekStart: text("week_start").notNull(),
  activatedAt: timestamp("activated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const financeReportEvents = pgTable("finance_report_events", {
  id: text("id").primaryKey(), emailId: text("email_id").notNull(), eventType: text("event_type").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(), reportId: text("report_id"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});
export const financeReportAiUsage = pgTable("finance_report_ai_usage", {
  id: text("id").primaryKey(), month: text("month").notNull(), model: text("model").notNull(),
  reservedMicros: integer("reserved_micros").notNull(), chargedMicros: integer("charged_micros"),
  status: text("status").notNull(), usage: jsonb("usage"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("finance_report_ai_month").on(t.month)]);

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
