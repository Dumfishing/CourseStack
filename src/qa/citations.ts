/**
 * 引用抽取与校验。
 *
 * 只做四件事：
 *   1. 把模型写的各种括号统一成 [第N页]
 *   2. 抽出所有引用标签
 *   3. 逐个对"这次真正给它的片段"核对 —— 不在片段里的，一律算假引用
 *   4. 一条真引用都没有 → 拒答（宁可不答，也不给用户看一段没有出处的答案）
 */
import type { SearchHit } from "../search/search.js";

/** 全局正则：第3页 / 第12段 / 第5张 / 第40行 */
const CITE_RE = /第(\d+)(页|张|段|行)/g;

/** 全角括号、圆括号、方括号内空格，全部收成标准写法 */
export function normalizeAnswer(s: string): string {
  return s
    .replace(/[［【（(]\s*(第\s*\d+\s*[页张段行])\s*[］】）)]/g, "[$1]")
    .replace(/\[\s*第\s*(\d+)\s*(页|张|段|行)\s*\]/g, "[第$1$2]")
    .replace(/第\s*(\d+)\s*(页|张|段|行)/g, "第$1$2");
}

/** 抽出所有引用标签，去重，保持出现顺序 */
export function extractCitations(text: string): string[] {
  const norm = normalizeAnswer(text);
  const out: string[] = [];
  for (const m of norm.matchAll(CITE_RE)) out.push(`第${m[1]}${m[2]}`);
  return [...new Set(out)];
}

/** 拆成"能对上片段"和"对不上"的两类 */
export function splitCitations(
  answer: string,
  hits: SearchHit[],
): { valid: string[]; invalid: string[] } {
  const allowed = new Set(hits.map((h) => h.label));
  const all = extractCitations(answer);
  return {
    valid: all.filter((c) => allowed.has(c)),
    invalid: all.filter((c) => !allowed.has(c)),
  };
}

/** 把假引用从答案里抹掉：用户不该看到"第 9 页"，而第 9 页根本没给它 */
export function stripLabels(answer: string, labels: string[]): string {
  let out = answer;
  for (const l of labels) {
    out = out.split(`[${l}]`).join("");
    out = out.split(l).join("");
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

/** 模型自己说"没找到"—— 这不算答，算拒答 */
export function looksLikeNotFound(answer: string): boolean {
  return /(没有找到|没找到|未找到|找不到|没有相关|无法回答)/.test(answer);
}