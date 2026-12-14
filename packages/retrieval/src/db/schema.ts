export const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS materials (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  abs           TEXT    NOT NULL UNIQUE,
  rel           TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  ext           TEXT    NOT NULL,
  size_bytes    INTEGER NOT NULL,
  mtime_ms      INTEGER NOT NULL,
  sha256        TEXT,
  status        TEXT    NOT NULL,
  error_code    TEXT,
  error_message TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS chunks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id   INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  text          TEXT    NOT NULL,
  char_count    INTEGER NOT NULL,
  locator_kind  TEXT    NOT NULL,
  locator_value INTEGER NOT NULL,
  UNIQUE (material_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_chunks_material ON chunks(material_id);

-- W3 加的倒排表：一行 = "这个词" 出现在 "这一块"。
-- 主键 (term, chunk_id) 就是索引本身，所以查一个词是一次范围扫描，不用再建索引。
-- 不存词频：W3 排序用 idf + 覆盖率 + 块长，用不到 tf；要加再说。
CREATE TABLE IF NOT EXISTS chunk_terms (
  term      TEXT    NOT NULL,
  chunk_id  INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  PRIMARY KEY (term, chunk_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_chunk_terms_chunk ON chunk_terms(chunk_id);
`;