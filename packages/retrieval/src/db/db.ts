import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA } from "./schema.js";

// 不要用 process.cwd()：从哪个目录启动，cwd 就是哪，DB 会跑到别处去
const here = path.dirname(fileURLToPath(import.meta.url));
export const DB_PATH = path.resolve(here, "../../data/xueqi.db");

export function openDb(): DatabaseSync {
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec(SCHEMA);   // 全是 IF NOT EXISTS，跑多少次都安全
  return db;
}