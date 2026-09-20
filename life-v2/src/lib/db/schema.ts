import {
  customType,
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
