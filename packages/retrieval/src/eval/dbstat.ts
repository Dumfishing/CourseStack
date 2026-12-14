
import { openDb } from "../db/db.js";

const db = openDb();
const args = process.argv.slice(2);
const di = args.indexOf("--delete-prefix");

if (di >= 0) {
  const prefix = args[di + 1];
  if (!prefix) {
    console.error('用法：pnpm dbstat --delete-prefix "D:\\xueqi\\big-1000"');
    process.exit(1);
  }
  const r = db.prepare("DELETE FROM materials WHERE substr(abs, 1, ?) = ?").run(prefix.length, prefix);
  console.log(`按前缀删掉 ${Number(r.changes)} 行（${prefix}）—— 删完记得 pnpm index`);
}

const one = (sql: string): number => Number((db.prepare(sql).get() as any).n ?? 0);
const df = (term: string): number => Number((db.prepare("SELECT count(1) n FROM chunk_terms WHERE term = ?").get(term) as any).n ?? 0);

console.log(`materials=${one("SELECT count(1) n FROM materials")}  chunks=${one("SELECT count(1) n FROM chunks")}  chunk_terms=${one("SELECT count(1) n FROM chunk_terms")}`);
console.log(`空块=${one("SELECT count(1) n FROM chunks WHERE text = ''")}`);
// 下面这三个数 D4 要用：索引行数应该因为过滤页码而变少，"页" 的 df 应该明显下降
console.log(`索引：页 df=${df("页")}  "第" df=${df("第")}  "共" df=${df("共")}`);

console.log("按状态：");
for (const r of db.prepare("SELECT status, coalesce(error_code,'-') code, count(1) n FROM materials GROUP BY status, error_code ORDER BY status").all() as any[]) {
  console.log(`  ${r.status}\t${r.code}\t${r.n}`);
}

console.log("样本（rel 以 S 开头）：");
for (const r of db.prepare("SELECT id, name, status, coalesce(error_code,'-') code FROM materials WHERE rel LIKE 'S%' ORDER BY rel").all() as any[]) {
  console.log(`  ${r.id}\t${r.code}\t${r.name}`);
}
db.close();