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

await client.execute(`
  CREATE TABLE IF NOT EXISTS operations (
    id          TEXT PRIMARY KEY,
    tool        TEXT NOT NULL,
    before      TEXT,
    after       TEXT,
    revertible  INTEGER NOT NULL DEFAULT 1,
    reverted_at TEXT,
    created_at  TEXT NOT NULL
  )
`);

await client.execute(`
  CREATE TABLE IF NOT EXISTS runs (
    id          TEXT PRIMARY KEY,
    input       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PLANNING',
    plan        TEXT NOT NULL,
    clarify     TEXT,
    created_at  TEXT NOT NULL,
    finished_at TEXT
  )
`);

await client.execute(`
  CREATE TABLE IF NOT EXISTS steps (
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
  )
`);

console.log("✅ 建表完成：courses、tasks、operations、runs、steps");
