/**
 * 口语问句清洗：只删「不承载信息」的词，绝不删技术词。
 *
 * 两条铁律：
 *  1. 只删清单里的词，不做分词、不做同义词（同义词是 W5 的事，本周不动）。
 *  2. 清洗后如果**一条都搜不到**，调用方要退回原始问句 —— 降级不许倒退。
 */
import type { DatabaseSync } from "node:sqlite";
import { searchChunks } from "./search.js";
import type { SearchHit, SearchOptions } from "./search.js";

/** 按长度倒序放，保证「为什么」先于「什么」被删掉 */
const FILLERS = [
  "帮我看看", "帮我看", "我想知道", "可不可以", "能不能", "怎么样", "为什么", "是什么",
  "什么叫", "那个", "这个", "到底", "究竟", "怎么", "怎样", "如何", "为啥", "请问",
  "一下", "想问", "咋", "吗", "呢", "啊", "呀", "吧", "哦", "嘛",
];

export function cleanQuery(q: string): string {
  let s = q.trim();
  for (const f of FILLERS) s = s.split(f).join("");
  s = s.replace(/[，。？！、,.?!\s]+/g, " ").trim();
  return s.length >= 2 ? s : q.trim();     // 删空了就退回原句
}

/**
 * 清洗 → 检索；清洗后 0 命中就退回原句再搜一次。
 * 返回的 hits 不变，调用方（ask / eval / http）都不用改逻辑。
 */
export function searchWithFallback(db: DatabaseSync, q: string, opts: SearchOptions = {}): SearchHit[] {
  const cleaned = cleanQuery(q);
  if (cleaned !== q.trim()) {
    const a = searchChunks(db, cleaned, opts);
    if (a.length > 0) return a;
  }
  return searchChunks(db, q, opts);
}