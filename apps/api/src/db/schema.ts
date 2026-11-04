import { create } from "domain";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const courses = sqliteTable("courses", {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    color: text("color"),
    createdAt: text("created_at").notNull(),
});