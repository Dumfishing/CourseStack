/**
 * pnpm explain —— 看检索到底走没走索引。
 * 每条打印「SEARCH …」= 走索引/范围扫描；「SCAN …」= 全表扫，那才是问题。
 */
import { openDb } from "../db/db.js";

const db = openDb();
const plans: Array<[string, string]> = [
  ["df 统计（GROUP BY term）", "SELECT term, count(1) n FROM chunk_terms WHERE term IN ('循环', '结构') GROUP BY term"],
  ["取候选块（term + LIMIT）", "SELECT chunk_id FROM chunk_terms WHERE term = '循环' LIMIT 400"],
  ["取正文（id IN …）", "SELECT c.id, c.text FROM chunks c WHERE c.id IN (1, 2, 3)"],
];

for (const [label, sql] of plans) {
  console.log(`--- ${label}`);
  console.log(`    ${sql}`);
  for (const r of db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as any[]) {
    console.log(`    → ${r.detail}`);
  }
}
db.close();