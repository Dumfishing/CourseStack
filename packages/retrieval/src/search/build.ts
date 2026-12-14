/**
 * 建索引。
 *
 * 顺序很重要：先扫一遍 chunks 表，切 term，写进 chunk_terms 表。
 * 全量重建时"先 DELETE 再 INSERT"，和 W2 入库一个套路：重跑不翻倍。
 */
import type { DatabaseSync } from "node:sqlite";
import { uniqueTerms } from "./terms.js";


const NOISE_LINE = /^(第\s*\d+\s*(页|张)(\s*[/／]\s*共?\s*\d+\s*(页|张))?|\d+\s*[/／]\s*\d+|page\s*\d+(\s*of\s*\d+)?|-\s*\d+\s*-)$/i;

export interface IndexStats {
  chunks: number;
  rows: number;      // 写进 chunk_terms 的行数（term × chunk）
  terms: number;     // 不同的 term 个数
  ms: number;
}


export function stripNoiseLines(text: string): string {
  return text
    .split("\n")
    .filter((l) => !NOISE_LINE.test(l.trim()))
    .join("\n");
}


export function rebuildIndex(db: DatabaseSync): IndexStats {
  const t0 = Date.now();
  const total = Number((db.prepare("SELECT count(*) AS n FROM chunks").get() as any)?.n ?? 0);

  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM chunk_terms");
    const ins = db.prepare("INSERT OR IGNORE INTO chunk_terms (term, chunk_id) VALUES (?, ?)");
    // 一次读进内存：几万块 × 500 字 ≈ 几十 MB，W3 的规模够用；
    // 真到 10 万块再换 iterate()，别现在优化。
    const rows = db.prepare("SELECT id, text FROM chunks ORDER BY id").all() as Array<{
      id: number | bigint;
      text: string;
    }>;

    let n = 0;
    for (const r of rows) {
      for (const t of uniqueTerms(stripNoiseLines(String(r.text)))) {
        ins.run(t, Number(r.id));
        n++;
      }
    }
    db.exec("COMMIT");

    const terms = Number(
      (db.prepare("SELECT count(*) AS n FROM (SELECT term FROM chunk_terms GROUP BY term)").get() as any)?.n ?? 0,
    );
    return { chunks: total, rows: n, terms, ms: Date.now() - t0 };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}