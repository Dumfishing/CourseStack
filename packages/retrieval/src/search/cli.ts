/**
 * pnpm index —— 第 2 天的独立入口。
 * 单独拿出来，是为了在 D2 就能验"索引对不对"，不用等 D6 的 scan 串起来。
 */
import { openDb } from "../db/db.js";
import { rebuildIndex } from "./build.js";


const db = openDb();
const s = rebuildIndex(db);
console.log(`chunks=${s.chunks}  term行=${s.rows}  不同词=${s.terms}  耗时=${s.ms}ms`);

const top = db
  .prepare("SELECT term, count(*) AS n FROM chunk_terms GROUP BY term ORDER BY n DESC LIMIT 10")
  .all() as Array<{ term: string; n: number }>;
console.log("\n出现最多的 10 个词（应该都是真词，出现一堆单字母说明英文被切碎了）：");
for (const t of top) console.log(`  ${t.term}\t${t.n}`);

if (s.rows === 0) console.log("\n⚠️ 0 行：库里还没有 chunks，先跑 pnpm scan");
db.close();