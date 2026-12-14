import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Chunk } from "../chunk/chunk.js";
import type { FileEntry } from "../scan/types.js";

export interface MaterialRow {
  entry: FileEntry;
  status: "ok" | "failed";
  errorCode?: string;
  errorMessage?: string;
  chunks: Chunk[];
}

/**
 * 一份文件一次事务：先按 abs 删旧行（chunks 靠 CASCADE 一起删），再插。
 * 这就是"重跑不翻倍"的全部秘密。
 */
export function saveMaterial(db: DatabaseSync, row: MaterialRow): number {
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM materials WHERE abs = ?").run(row.entry.abs);

    const res = db.prepare(`
      INSERT INTO materials (abs, rel, name, ext, size_bytes, mtime_ms, status, error_code, error_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.entry.abs,
      row.entry.rel,
      path.basename(row.entry.abs),
      row.entry.ext,
      row.entry.size,
      row.entry.mtimeMs,
      row.status,
      row.errorCode ?? null,
      row.errorMessage ?? null,
    );

    const id = Number(res.lastInsertRowid);
    const st = db.prepare(`
      INSERT INTO chunks (material_id, seq, text, char_count, locator_kind, locator_value)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const c of row.chunks) {
      st.run(id, c.seq, c.text, c.text.length, c.locator.kind, c.locator.value);
    }

    db.exec("COMMIT");
    return id;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}