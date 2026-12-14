/**
 * pnpm ask "问题" —— 演示用。终端里直接看"答案 + 引用 + 原文片段"。
 * 加 --fake 用假模型（不联网），加 --material 3 限定某一份资料。
 */
import { openDb } from "../db/db.js";
import { loadConfig } from "../llm/client.js";
import { ask } from "./ask.js";

const args = process.argv.slice(2);
let materialId: number | undefined;
const mi = args.indexOf("--material");
if (mi >= 0) {
  materialId = Number(args[mi + 1]);
  args.splice(mi, 2);
}
const q = args.filter((a) => !a.startsWith("--")).join(" ");
if (!q) {
  console.error('用法：pnpm ask "你的问题" [--material 3]');
  process.exit(1);
}

const cfg = loadConfig();
if (args.includes("--fake")) cfg.fake = true;

const db = openDb();
const r = await ask(db, q, { materialId, config: cfg });
db.close();

console.log(`\n问题：${r.question}`);
console.log(`结果：${r.refused ? "拒答" : "回答"}（${r.reason}）  耗时 ${r.tookMs}ms${r.usedFake ? "  [假模型]" : ""}`);
console.log(`\n答案：${r.answer}`);
if (r.citations.length > 0) {
  console.log("\n引用：");
  for (const c of r.citations) console.log(`  [${c.label}] ${c.name}（materialId=${c.materialId}）`);
}
if (r.invalidCitations.length > 0) console.log(`\n⚠️ 模型写了但片段里没有的引用（已从答案里抹掉）：${r.invalidCitations.join(" ")}`);
if (r.hits.length > 0) {
  console.log("\n检索到的片段：");
  for (const h of r.hits) console.log(`  ${h.label}  ${h.name}  score=${h.score.toFixed(2)}`);
}
if (r.usage) console.log(`\ntokens：prompt ${r.usage.promptTokens ?? "?"} / completion ${r.usage.completionTokens ?? "?"}`);