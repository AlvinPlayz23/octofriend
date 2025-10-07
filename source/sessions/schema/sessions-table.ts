import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const sessionsTable = sqliteTable("sessions", {
  id: integer().primaryKey({ autoIncrement: true }),
  sessionId: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  history: text().notNull(), // JSON-serialized HistoryItem[]
  modelOverride: text(),
  metadata: text(), // JSON for additional metadata
});