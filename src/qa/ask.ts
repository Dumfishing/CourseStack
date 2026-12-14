/**
 * ask()：整条链路。
 *
 * 顺序是固定的，别改：
 *   问题 → 检索 → 没结果就直接拒（不调模型，省钱也省得它编）
 *        → 拼 prompt → 调模型 → 解析 JSON
 *        → 抽引用 → 和"这次给它的片段"核对
 *        → 一条真引用都没有 → 拒
 *
 * 特别注意：不要用"分数 < 0.6 就拒"这种绝对阈值。
 * 库大库小分数差一个量级，换个目录就全错；拒答只认三条硬规则。
 */
import type { DatabaseSync } from "node:sqlite";
import { chatJson, loadConfig, LlmError } from "../llm/client.js";
import type { LlmConfig } from "../llm/client.js";
import { searchChunks } from "../search/search.js";
import type { SearchHit } from "../search/search.js";
import { parseModelAnswer } from "./answer.js";
import { looksLikeNotFound, normalizeAnswer, splitCitations, stripLabels } from "./citations.js";
import { buildMessages } from "./prompt.js";

export type AskReason =
  | "OK"
  | "BAD_QUESTION"
  | "NO_HIT"
  | "NO_CITATION"
  | "BAD_JSON"
  | "LLM_ERROR";

export interface Citation {
  label: string;
  kind: string;
  value: number;
  chunkId: number;
  materialId: number;
  name: string;
}

export interface AskResult {
  question: string;
  refused: boolean;
  reason: AskReason;
  answer: string;
  citations: Citation[];
  invalidCitations: string[];   // 模型写了、但片段里没有的页 —— 报告里可以用来讲"我们抓到了假引用"
  hits: SearchHit[];            // 拒答时前端就展示这几段原文，而不是空白
  rawAnswer?: string;           // 调试用：模型原话
  usedFake: boolean;
  tookMs: number;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface AskOptions {
  materialId?: number;
  limit?: number;
  config?: LlmConfig;
}

const REFUSAL_TEXT = "资料里没有找到相关内容。";

function refuse(
  question: string,
  reason: AskReason,
  hits: SearchHit[],
  tookMs: number,
  extra: Partial<AskResult> = {},
): AskResult {
  return {
    question,
    refused: true,
    reason,
    answer: extra.answer ?? REFUSAL_TEXT,
    citations: [],
    invalidCitations: [],
    hits,
    usedFake: extra.usedFake ?? false,
    tookMs,
    ...extra,
  };
}

/** 没申请到 key 也能把链路跑通：拿最相关的那段原文，假装是模型答的 */
function fakeModelAnswer(hits: SearchHit[]): string {
  const top = hits[0];
  const snippet = top.text.replace(/\s+/g, " ").slice(0, 120);
  return JSON.stringify({ answer: `${snippet}…[${top.label}]`, citations: [top.label] });
}

export async function ask(db: DatabaseSync, question: string, opts: AskOptions = {}): Promise<AskResult> {
  const t0 = Date.now();
  const q = question.trim();
  if (q.length < 2 || q.length > 200) {
    return refuse(q, "BAD_QUESTION", [], Date.now() - t0);
  }

  const cfg = opts.config ?? loadConfig();
  const hits = searchChunks(db, q, { limit: opts.limit ?? 5, materialId: opts.materialId });
  if (hits.length === 0) return refuse(q, "NO_HIT", hits, Date.now() - t0);

  const messages = buildMessages(q, hits);

  let content: string;
  let usage: AskResult["usage"];
  let usedFake = false;
  try {
    if (cfg.fake) {
      usedFake = true;
      content = fakeModelAnswer(hits);
    } else {
      const r = await chatJson(messages, cfg);
      content = r.content;
      usage = { promptTokens: r.promptTokens, completionTokens: r.completionTokens };
    }
  } catch (e) {
    const msg = e instanceof LlmError ? `[${e.code}] ${e.message}` : e instanceof Error ? e.message : String(e);
    console.error(`ask() 调模型失败：${msg}`);
    return {
      ...refuse(q, "LLM_ERROR", hits, Date.now() - t0),
      answer: "模型服务现在不可用，下面这几段原文可以先看。",
      rawAnswer: msg,
    };
  }

  let parsed;
  try {
    parsed = parseModelAnswer(content);
  } catch (e) {
    return {
      ...refuse(q, "BAD_JSON", hits, Date.now() - t0),
      rawAnswer: content.slice(0, 500) + `\n（${e instanceof Error ? e.message : String(e)}）`,
      usedFake,
    };
  }

  const answer = normalizeAnswer(parsed.answer);
  if (looksLikeNotFound(answer)) {
    return { ...refuse(q, "NO_CITATION", hits, Date.now() - t0), rawAnswer: parsed.answer, usedFake };
  }

  const { valid, invalid } = splitCitations(answer, hits);
  if (valid.length === 0) {
    // 这是最值钱的一条：模型答了，但一句出处都没有 —— 不给用户看
    return {
      ...refuse(q, "NO_CITATION", hits, Date.now() - t0),
      rawAnswer: parsed.answer,
      invalidCitations: invalid,
      usedFake,
    };
  }

  const cleaned = invalid.length > 0 ? stripLabels(answer, invalid) : answer;
  const citations: Citation[] = valid.map((label) => {
    const h = hits.find((x) => x.label === label)!;
    return {
      label,
      kind: h.locator.kind,
      value: h.locator.value,
      chunkId: h.chunkId,
      materialId: h.materialId,
      name: h.name,
    };
  });

  return {
    question: q,
    refused: false,
    reason: "OK",
    answer: cleaned,
    citations,
    invalidCitations: invalid,
    hits,
    rawAnswer: parsed.answer,
    usedFake,
    tookMs: Date.now() - t0,
    usage,
  };
}