import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const subAgentsTable = sqliteTable("sub_agents", {
  id: integer().primaryKey({ autoIncrement: true }),
  agentId: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  systemPrompt: text().notNull(),
  tools: text().notNull(), // JSON array of available tools
  config: text(), // JSON for additional configuration
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
  metadata: text(), // JSON for extra metadata
});