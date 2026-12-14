import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../parse/index.js";
import type { ParseResult } from "../parse/types.js";
import { loadManifest, SAMPLES_ROOT } from "./manifest.js";
import type { Sample } from "./manifest.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

interface Row {
  s: Sample;
  ok: boolean;          // 判定通过
  why: string;          // 不通过的原因（通过就是 ""）
  code: string;         // 实际错误码，成功是 "-"
  chars: number;
  blocks: number;
  ms: number;
  bad: number;          // U+FFFD 个数（疑似乱码，只记录不判死）
  failKind: string;     // "崩溃" | "假成功" | "码不准" | "内容不足" | "定位错" | ""
}

function judge(s: Sample, r: ParseResult | null, thrown: string | null): { pass: boolean; why: string; kind: string } {
  if (thrown) return { pass: false, why: `抛异常：${thrown}`, kind: "崩溃" };

  if (!s.expect.ok) {
    if (!r!.ok) {
      return r!.code === s.expect.code
        ? { pass: true, why: "", kind: "" }
        : { pass: false, why: `期望 ${s.expect.code}，实际 ${r!.code}`, kind: "码不准" };
    }
    return { pass: false, why: "期望失败，实际成功", kind: "假成功" };
  }

  if (!r!.ok) return { pass: false, why: `期望成功，实际 ${r!.code}`, kind: "内容不足" };

  const blocks = r!.blocks;
  const chars = blocks.reduce((n, b) => n + b.text.length, 0);
  if (blocks.length < s.expect.minBlocks) return { pass: false, why: `块数 ${blocks.length} < ${s.expect.minBlocks}`, kind: "内容不足" };
  if (chars < s.expect.minChars) return { pass: false, why: `字数 ${chars} < ${s.expect.minChars}`, kind: "内容不足" };

  let last = 0;
  for (const [i, b] of blocks.entries()) {
    if (b.text.trim() === "") return { pass: false, why: `第 ${i + 1} 块是空块`, kind: "定位错" };
    if (b.locator.kind !== s.expect.locator) {
      return { pass: false, why: `第 ${i + 1} 块 locator=${b.locator.kind}，期望 ${s.expect.locator}`, kind: "定位错" };
    }
    if (b.locator.value < 1) return { pass: false, why: `第 ${i + 1} 块 locator=${b.locator.value}（从 1 开始）`, kind: "定位错" };
    if (b.locator.value < last) return { pass: false, why: `第 ${i + 1} 块 locator 回退（${last} → ${b.locator.value}）`, kind: "定位错" };
    last = b.locator.value;
  }
  return { pass: true, why: "", kind: "" };
}

const { manifest, absOf } = await loadManifest();
console.log(`样本：${manifest.samples.length} 份（${SAMPLES_ROOT}）\n`);

const rows: Row[] = [];
for (const s of manifest.samples) {
  const t0 = performance.now();
  let r: ParseResult | null = null;
  let thrown: string | null = null;
  try {
    r = await parseFile(absOf(s), s.format);      // ← 走的是产品用的同一个解析入口
  } catch (e) {
    thrown = e instanceof Error ? e.message : String(e);
  }
  const ms = Number((performance.now() - t0).toFixed(1));
  const j = judge(s, r, thrown);
  const text = r?.ok ? r.blocks.map((b) => b.text).join("\n") : "";
  const blocks = r?.ok ? r.blocks.length : 0;
  rows.push({
    s,
    ok: j.pass,
    why: j.why,
    code: r?.ok ? "-" : (thrown ? "THREW" : r!.code),
    chars: text.length,
    blocks,
    ms,
    bad: (text.match(/\uFFFD/g) ?? []).length,
    failKind: j.kind,
  });
  console.log(`${j.pass ? "✅" : "❌"} ${s.id} ${s.format.padEnd(4)} ${String(blocks).padStart(3)} 块 ${String(text.length).padStart(5)} 字 ${String(ms).padStart(6)}ms ${j.pass ? "" : "← " + j.why}`);
}

// ---------- 统计 ----------
const total = rows.length;
const pass = rows.filter((r) => r.ok).length;
const negatives = rows.filter((r) => !r.s.expect.ok).length;
const posPass = rows.filter((r) => r.s.expect.ok && r.ok).length;
const posTotal = rows.filter((r) => r.s.expect.ok).length;

const byFormat = new Map<string, { pass: number; total: number }>();
for (const r of rows) {
  const k = r.s.format;
  const cur = byFormat.get(k) ?? { pass: 0, total: 0 };
  cur.total++;
  if (r.ok) cur.pass++;
  byFormat.set(k, cur);
}

const pct = (a: number, b: number): string => (b ? ((a / b) * 100).toFixed(1) + "%" : "—");
const lines: string[] = [];
lines.push("# W4 解析成功率表（自动生成）", "");
lines.push(`- 生成时间：${new Date().toLocaleString("zh-CN")}`);
lines.push(`- 数据集：\`${manifest.dataset}\`（${manifest.builtAt}，标注：${manifest.labeler}）`);
lines.push(`- 样本目录：\`${SAMPLES_ROOT}\``);
lines.push(`- 全部 ${total} 份（含 ${negatives} 份故意做坏的负样本）：**成功 ${pass}/${total} = ${pct(pass, total)}**`);
lines.push(`- 排除负样本：**${posPass}/${posTotal} = ${pct(posPass, posTotal)}**`);
lines.push("", "## 一、按格式", "", "| 格式 | 成功 | 成功率 |", "|---|---|---|");
for (const [k, v] of byFormat) lines.push(`| ${k.toUpperCase()} | ${v.pass}/${v.total} | ${pct(v.pass, v.total)} |`);

lines.push("", "## 二、逐份结果", "", "| ID | 文件 | 格式 | 角色 | 期望 | 实际 | 块数 | 字数 | 耗时 | 判定 | 备注 |", "|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  const expect = r.s.expect.ok ? "成功" : r.s.expect.code;
  const actual = r.code === "-" ? "成功" : r.code;
  const note = r.ok ? (r.bad > 0 ? `含 ${r.bad} 个乱码字符` : "") : `${r.failKind}：${r.why}`;
  lines.push(`| ${r.s.id} | ${r.s.file} | ${r.s.format} | ${r.s.role} | ${expect} | ${actual} | ${r.blocks} | ${r.chars} | ${r.ms}ms | ${r.ok ? "✅" : "❌"} | ${note} |`);
}

lines.push("", "## 三、失败分类", "", "| 类别 | 份数 | 说明 |", "|---|---|---|");
const kinds = new Map<string, number>();
for (const r of rows.filter((x) => !x.ok)) kinds.set(r.failKind, (kinds.get(r.failKind) ?? 0) + 1);
for (const [k, v] of kinds) lines.push(`| ${k} | ${v} | ${k === "假成功" ? "解析器把坏样本当成功，最严重" : "见逐份结果"} |`);

const out = path.join(ROOT, "notes", "w4-parse.md");
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, lines.join("\n") + "\n", "utf8");

console.log(`\n成功 ${pass}/${total}（${pct(pass, total)}）；排除负样本 ${posPass}/${posTotal}（${pct(posPass, posTotal)}）`);
console.log(`已写入 ${out}`);
if (posPass < posTotal) process.exitCode = 1;   // 正样本有失败 → 非 0，方便 CI / 回归脚本用