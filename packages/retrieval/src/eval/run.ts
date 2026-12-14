import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../db/db.js";
import type { SearchHit } from "../search/search.js";
import { searchWithFallback } from "../search/query.js";
import { ask } from "../qa/ask.js";
import { QUESTIONS } from "./questions.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const withAsk = process.argv.includes("--ask");
const db = openDb();

interface Row {
  id: number;
  q: string;
  batch: 3 | 4;
  inScope: boolean;
  expect: string;
  top1: string;
  hitStrict: boolean;
  hitLoose: boolean;
  ms: number;
}

function hitOf(h: SearchHit, name?: string, label?: string): boolean {
  return !!name && h.name.includes(name) && (!label || h.label === label);
}

const rows: Row[] = [];
for (const item of QUESTIONS) {
  const t0 = performance.now();
  const hits = searchWithFallback(db, item.q, { limit: 5 });
  const ms = Number((performance.now() - t0).toFixed(1));
  rows.push({
    id: item.id,
    q: item.q,
    batch: item.batch,
    inScope: item.inScope,
    expect: [item.expectName, item.expectLabel].filter(Boolean).join(" ") || "—",
    top1: hits[0] ? `${hits[0].name} ${hits[0].label}` : "（无命中）",
    hitStrict: item.inScope && hits.some((h) => hitOf(h, item.expectName, item.expectLabel)),
    hitLoose: item.inScope && hits.some((h) => hitOf(h, item.expectName)),
    ms,
  });
}

const inScope = rows.filter((r) => r.inScope);
const strict = inScope.filter((r) => r.hitStrict).length;
const loose = inScope.filter((r) => r.hitLoose).length;
const pct = (a: number, b: number): string => (b ? ((a / b) * 100).toFixed(1) + "%" : "—");

const lines: string[] = [];
lines.push("# W4 检索与问答评测（自动生成）", "");
lines.push(`- 生成时间：${new Date().toLocaleString("zh-CN")}`);
lines.push(`- 题库：${QUESTIONS.length} 题（可答 ${inScope.length} / 必拒 ${rows.length - inScope.length}）`);
lines.push(`- 命中@5（严格：同文件 + 同位置）：**${strict}/${inScope.length} = ${pct(strict, inScope.length)}**`);
lines.push(`- 命中@5（宽松：同文件即可）：${loose}/${inScope.length} = ${pct(loose, inScope.length)}`);
for (const b of [3, 4] as const) {
  const sub = inScope.filter((r) => r.batch === b);
  lines.push(`- batch ${b}：${sub.filter((r) => r.hitStrict).length}/${sub.length} = ${pct(sub.filter((r) => r.hitStrict).length, sub.length)}`);
}

lines.push("", "## 一、逐题结果", "", "| # | batch | 问题 | 期望 | top-1 | 严格 | 宽松 | 耗时 |", "|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  lines.push(
    `| ${r.id} | ${r.batch} | ${r.q} | ${r.expect} | ${r.top1} | ${r.inScope ? (r.hitStrict ? "✅" : "❌") : "—"} | ${r.inScope ? (r.hitLoose ? "✅" : "❌") : "—"} | ${r.ms}ms |`,
  );
}

if (withAsk) {
  const outOfScope = QUESTIONS.filter((q) => !q.inScope);
  lines.push("", "## 二、拒答（10 题）", "", "| # | 问题 | 拒了？ | reason | 耗时 |", "|---|---|---|---|---|");
  let refused = 0;
  for (const item of outOfScope) {
    const r = await ask(db, item.q);
    if (r.refused) refused++;
    lines.push(`| ${item.id} | ${item.q} | ${r.refused ? "✅" : "❌ 答了"} | ${r.reason} | ${r.tookMs}ms |`);
  }
  lines.push("", `拒答 **${refused}/${outOfScope.length}**`);

  lines.push("", "## 三、误拒（20 道可答题，看有没有该答没答）", "", "| # | 问题 | refused | reason | 引用 |", "|---|---|---|---|---|");
  let falseRefusal = 0;
  for (const item of QUESTIONS.filter((q) => q.inScope)) {
    const r = await ask(db, item.q);
    if (r.refused) falseRefusal++;
    lines.push(`| ${item.id} | ${item.q} | ${r.refused ? "拒了" : "答了"} | ${r.reason} | ${r.citations.map((c) => c.label).join(" ") || "—"} |`);
  }
  lines.push("", `误拒 **${falseRefusal}/20**（> 3 说明检索或 prompt 有问题）`);
}

const out = path.join(ROOT, "notes", "w4-eval.md");
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, lines.join("\n") + "\n", "utf8");
console.log(lines.join("\n"));
console.log(`\n已写入 ${out}`);
db.close();