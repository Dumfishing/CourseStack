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

export const materials = sqliteTable("materials", {
  id: text("id").primaryKey(),
  courseId: text("course_id").notNull(),
  title: text("title").notNull(),
  folderId: text("folder_id"),
  tag: text("tag"),
  ext: text("ext"),
  size: integer("size"),
  content: text("content"),
  createdAt: text("created_at").notNull(),
});

export const materialChunks = sqliteTable("material_chunks", {
  id: text("id").primaryKey(),
  materialId: text("material_id").notNull(),
  seq: integer("seq").notNull(),
  text: text("text").notNull(),
  label: text("label").notNull(),
  locatorKind: text("locator_kind"),
  locatorValue: integer("locator_value"),
});

export const scheduleSlots = sqliteTable("schedule_slots", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  title: text("title"),
  startAt: text("start_at").notNull(),
  endAt: text("end_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const reports = sqliteTable("reports", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  fromAt: text("from_at").notNull(),
  toAt: text("to_at").notNull(),
  courseIds: text("course_ids"),
  content: text("content"),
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
