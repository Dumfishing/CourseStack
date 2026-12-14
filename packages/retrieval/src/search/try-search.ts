/**
 * D3 的验收脚本：直接查库，打印前 5 条。
 * 用法：pnpm exec tsx src/search/try-search.ts "KVL"
 * 打印 prompt：加 --prompt（D4 用）
 */
import { openDb } from "../db/db.js";
import { buildMessages, renderPrompt } from "../qa/prompt.js";
import { searchChunks } from "./search.js";

const args = process.argv.slice(2);
const printPrompt = args.includes("--prompt");
const q = args.filter((a) => !a.startsWith("--")).join(" ");
if (!q) {
  console.error('用法：pnpm exec tsx src/search/try-search.ts "问题或关键词" [--prompt]');
  process.exit(1);
}

const db = openDb();
const t0 = performance.now();
const hits = searchChunks(db, q, { limit: 5 });
const ms = (performance.now() - t0).toFixed(1);

console.log(`问题：${q}`);
console.log(`命中 ${hits.length} 块，耗时 ${ms}ms\n`);
for (const [i, h] of hits.entries()) {
  console.log(`${i + 1}. 《${h.name}》 ${h.label}  score=${h.score.toFixed(2)}  覆盖=${(h.coverage * 100).toFixed(0)}%`);
  console.log(`   term: ${h.matched.join(" / ") || "（LIKE 兜底）"}`);
  console.log(`   ${h.text.replace(/\s+/g, " ").slice(0, 120)}…\n`);
}

if (printPrompt) {
  if (hits.length === 0) console.log("没有片段，拼不出 prompt");
  else console.log(renderPrompt(buildMessages(q, hits)));
}
db.close();