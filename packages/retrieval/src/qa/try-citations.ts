/**
 * D5 的验收脚本：不依赖模型，
 * 用 6 条手写答案验"引用校验 + 拒答"这段逻辑本身。
 * 用法：pnpm exec tsx src/qa/try-citations.ts
 */
import type { SearchHit } from "../search/search.js";
import { extractCitations, splitCitations, stripLabels } from "./citations.js";

const hits = [
  { label: "第4页", locator: { kind: "page", value: 4 } },
  { label: "第2段", locator: { kind: "para", value: 2 } },
] as unknown as SearchHit[];

interface Case {
  name: string;
  answer: string;
  valid: number;
  invalid: number;
  refused: boolean;
}

const cases: Case[] = [
  { name: "正常引用", answer: "KVL 说闭合回路电压和为 0[第4页]", valid: 1, invalid: 0, refused: false },
  { name: "假引用", answer: "这个结论在第9页[第9页]", valid: 0, invalid: 1, refused: true },
  { name: "完全没有引用", answer: "KVL 说闭合回路电压和为 0", valid: 0, invalid: 0, refused: true },
  { name: "真假混写", answer: "定义见[第4页]，推导见[第12页]", valid: 1, invalid: 1, refused: false },
  { name: "全角括号", answer: "（第 4 页）给了定义", valid: 1, invalid: 0, refused: false },
  { name: "裸页码", answer: "见第2段", valid: 1, invalid: 0, refused: false },
];

let bad = 0;
for (const c of cases) {
  const { valid, invalid } = splitCitations(c.answer, hits);
  const refused = valid.length === 0;
  const ok = valid.length === c.valid && invalid.length === c.invalid && refused === c.refused;
  if (!ok) bad++;
  const cleaned = invalid.length > 0 ? stripLabels(c.answer, invalid) : c.answer;
  console.log(`${ok ? "✅" : "❌"} ${c.name}`);
  console.log(`   all=${JSON.stringify(extractCitations(c.answer))} valid=${valid.length} invalid=${invalid.length} 拒答=${refused}`);
  if (!ok) console.log(`   期望 valid=${c.valid} invalid=${c.invalid} 拒答=${c.refused}`);
  if (invalid.length > 0) console.log(`   抹掉假引用后：${cleaned}`);
}

console.log(`\n${cases.length - bad}/${cases.length} 通过`);
if (bad > 0) {
  console.log("有一条不过就别往下做 ask()：引用校验是全周唯一不能含糊的地方。");
  process.exit(1);
}