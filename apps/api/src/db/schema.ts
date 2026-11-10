import { create } from "domain";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const courses = sqliteTable("courses", {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    color: text("color"),
    createdAt: text("created_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  materialId: text("material_id"),
  title: text("title").notNull(),
  dueAt: text("due_at"),
  status: text("status").notNull().default("TODO"),
  priority: integer("priority").notNull().default(2),
  source: text("source").notNull().default("manual"),
  createdAt: text("created_at").notNull(),
});

export const operations = sqliteTable("operations", {
  id: text("id").primaryKey(),
  tool: text("tool").notNull(),
  before: text("before"),
  after: text("after"),
  revertible: integer("revertible").notNull().default(1),
  revertedAt: text("reverted_at"),
  createdAt: text("created_at").notNull(),
});