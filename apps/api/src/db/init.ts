import { client } from "./client";

await client.execute(`
  CREATE TABLE IF NOT EXISTS courses (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT,
    created_at TEXT NOT NULL
  )
`);

await client.execute(`
  CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    course_id   TEXT NOT NULL,
    material_id TEXT,
    title       TEXT NOT NULL,
    due_at      TEXT,
    status      TEXT NOT NULL DEFAULT 'TODO',
    priority    INTEGER NOT NULL DEFAULT 2,
    source      TEXT NOT NULL DEFAULT 'manual',
    created_at  TEXT NOT NULL
  )
`);

console.log("✅ 建表完成:courses")