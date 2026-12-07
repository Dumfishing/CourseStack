import { client, db } from "./client";
import { courses, tasks } from "./schema";

// 建表语句：全部 IF NOT EXISTS，可重复执行
const DDL = [
  `CREATE TABLE IF NOT EXISTS courses (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    course_id   TEXT NOT NULL,
    material_id TEXT,
    title       TEXT NOT NULL,
    due_at      TEXT,
    status      TEXT NOT NULL DEFAULT 'TODO',
    priority    INTEGER NOT NULL DEFAULT 2,
    source      TEXT NOT NULL DEFAULT 'manual',
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS operations (
    id          TEXT PRIMARY KEY,
    tool        TEXT NOT NULL,
    before      TEXT,
    after       TEXT,
    revertible  INTEGER NOT NULL DEFAULT 1,
    reverted_at TEXT,
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
    id          TEXT PRIMARY KEY,
    input       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PLANNING',
    plan        TEXT NOT NULL,
    clarify     TEXT,
    created_at  TEXT NOT NULL,
    finished_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS steps (
    id          TEXT PRIMARY KEY,
    run_id      TEXT NOT NULL,
    idx         INTEGER NOT NULL,
    tool        TEXT NOT NULL,
    args        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PENDING',
    reason      TEXT,
    result      TEXT,
    error       TEXT,
    started_at  TEXT,
    finished_at TEXT
  )`,
];

/** 启动时确保表结构存在（幂等） */
export async function ensureSchema() {
  for (const sql of DDL) {
    await client.execute(sql);
  }
}

/** 首次启动（库里没有课程）时写入演示数据，保证打开就有东西可看 */
export async function seedIfEmpty() {
  const rows = await db.select().from(courses);
  if (rows.length > 0) return false;

  const now = new Date().toISOString();
  const c1 = crypto.randomUUID();
  const c2 = crypto.randomUUID();

  await db.insert(courses).values([
    { id: c1, name: "数据结构", color: "#2F6FEB", createdAt: now },
    { id: c2, name: "计算机网络", color: "#E07B39", createdAt: now },
  ]);

  await db.insert(tasks).values([
    {
      id: crypto.randomUUID(), courseId: c1, materialId: null,
      title: "实验2 二叉树遍历", dueAt: "2026-12-12T23:59:00+08:00",
      status: "TODO", priority: 1, source: "manual", createdAt: now,
    },
    {
      id: crypto.randomUUID(), courseId: c1, materialId: null,
      title: "第4章习题", dueAt: "2026-12-15T23:59:00+08:00",
      status: "TODO", priority: 2, source: "manual", createdAt: now,
    },
    {
      id: crypto.randomUUID(), courseId: c2, materialId: null,
      title: "计网实验报告", dueAt: "2026-12-18T23:59:00+08:00",
      status: "TODO", priority: 3, source: "manual", createdAt: now,
    },
  ]);

  return true;
}
