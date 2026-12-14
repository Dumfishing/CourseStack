/**
 * D4 的验收脚本：检索 → 拼 prompt → 调模型 → 解 JSON。
 * 用法：
 *   pnpm exec tsx src/qa/try-ask.ts "KVL 是什么" --fake    # 不联网，验解析
 *   pnpm exec tsx src/qa/try-ask.ts "KVL 是什么"           # 真调
 */
import { openDb } from "../db/db.js";
import { chatJson, loadConfig } from "../llm/client.js";
import { searchChunks } from "../search/search.js";
import { parseModelAnswer } from "./answer.js";
import { buildMessages, renderPrompt } from "./prompt.js";

const args = process.argv.slice(2);
const q = args.filter((a) => !a.startsWith("--")).join(" ");
const cfg = loadConfig();
if (args.includes("--fake")) cfg.fake = true;
if (!q) {
  console.error('用法：pnpm exec tsx src/qa/try-ask.ts "问题" [--fake]');
  process.exit(1);
}

const db = openDb();
const hits = searchChunks(db, q, { limit: 5 });
db.close();
if (hits.length === 0) {
  console.log("0 命中，先别调模型");
  process.exit(0);
}

const messages = buildMessages(q, hits);
console.log(renderPrompt(messages));

const t0 = Date.now();
let content: string;
if (cfg.fake) {
  const top = hits[0];
  content = JSON.stringify({
    answer: `${top.text.replace(/\s+/g, " ").slice(0, 120)}…[${top.label}]`,
    citations: [top.label],
  });
  console.log("\n（假模型，不联网）");
} else {
  const r = await chatJson(messages, cfg);
  content = r.content;
  console.log(`\n模型 ${r.model}  耗时 ${r.ms}ms  tokens ${r.promptTokens ?? "?"} + ${r.completionTokens ?? "?"}`);
}

console.log("\n=== 模型原话 ===");
console.log(content);
console.log("\n=== 解析结果 ===");
console.log(parseModelAnswer(content));
console.log(`\n端到端 ${Date.now() - t0}ms`);