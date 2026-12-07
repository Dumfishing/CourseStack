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

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  input: text("input").notNull(),
  status: text("status").notNull().default("PLANNING"),
  plan: text("plan").notNull(),
  clarify: text("clarify"),
  createdAt: text("created_at").notNull(),
  finishedAt: text("finished_at"),
});

export const steps = sqliteTable("steps", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  idx: integer("idx").notNull(),
  tool: text("tool").notNull(),
  args: text("args").notNull(),
  status: text("status").notNull().default("PENDING"),
  reason: text("reason"),
  result: text("result"),
  error: text("error"),
  startedAt: text("started_at"),
  finishedAt: text("finished_at"),
});
