import { client } from "./client";

await client.execute(`
  CREATE TABLE IF NOT EXISTS courses (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT,
    created_at TEXT NOT NULL
  )
`);

console.log("✅ 建表完成:courses")