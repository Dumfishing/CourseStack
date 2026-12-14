/**
 * 查。
 *
 * 一句话：把问题也切成 term，去 chunk_terms 里查"哪些块含这些 term"，
 * 算一个分，排完序取前 N 块。
 */
import type { DatabaseSync } from "node:sqlite";
import { locatorLabel } from "../parse/types.js";
import type { LocatorKind } from "../parse/types.js";
import { uniqueTerms } from "./terms.js";

export interface SearchHit {
  chunkId: number;
  materialId: number;
  name: string;
  rel: string;
  locator: { kind: LocatorKind; value: number };
  label: string;          // "第3页" / "第12段" —— 直接给前端显示
  text: string;
  score: number;
  matched: string[];      // 命中了哪几个 term（调参时看这个）
  coverage: number;       // 命中 term 数 / 参与打分的 term 数
}

export interface SearchOptions {
  limit?: number;
  materialId?: number;
}

const TUNE = {
  /** 覆盖率 0 的时候也保留 50% 分，避免"只中一个词"被一棍子打死 */
  coverageBase: 0.5,
  coverageWeight: 0.5,
  /** 300 字以内不罚；超过按 log 慢慢罚 */
  lengthNorm: 300,
  /** 出现在超过 35% 块里的 term 不单独计分（"的""the"级别的词） */
  maxDfRatio: 0.35,
  /** 每个 term 最多取 400 块，防止大库里一个词拉 2 万条 */
  perTermCap: 400,
  /** 参与打分的候选块上限 */
  maxCandidates: 60,
};

function countChunks(db: DatabaseSync, materialId?: number): number {
  const row = materialId
    ? db.prepare("SELECT count(*) AS n FROM chunks WHERE material_id = ?").get(materialId)
    : db.prepare("SELECT count(*) AS n FROM chunks").get();
  return Number((row as any)?.n ?? 0);
}

function rowToHit(row: Record<string, unknown>, extra: { score: number; matched: string[]; coverage: number }): SearchHit {
  const kind = String(row.locator_kind) as LocatorKind;
  const value = Number(row.locator_value);
  return {
    chunkId: Number(row.id),
    materialId: Number(row.material_id),
    name: String(row.name),
    rel: String(row.rel),
    locator: { kind, value },
    label: locatorLabel({ kind, value }),
    text: String(row.text),
    score: extra.score,
    matched: extra.matched,
    coverage: extra.coverage,
  };
}

export function searchChunks(db: DatabaseSync, q: string, opts: SearchOptions = {}): SearchHit[] {
  const limit = Math.max(1, Math.min(opts.limit ?? 5, 50));
  const terms = uniqueTerms(q).slice(0, 24);     // 问句一般不超 24 个 term
  if (terms.length === 0) return [];

  const N = Math.max(countChunks(db, opts.materialId), 1);

  // 1) 每个 term 有多少块含它（文档频率 df）。
  //    带了 materialId 时，df 也只能在这个范围内数，否则 N 小、df 大，词会被误判成"太常见"。
  const marks = terms.map(() => "?").join(",");
  const dfSql = opts.materialId
    ? `SELECT ct.term AS term, count(*) AS n FROM chunk_terms ct
       JOIN chunks c ON c.id = ct.chunk_id
       WHERE ct.term IN (${marks}) AND c.material_id = ?
       GROUP BY ct.term`
    : `SELECT term, count(*) AS n FROM chunk_terms WHERE term IN (${marks}) GROUP BY term`;
  const dfRows = (opts.materialId
    ? db.prepare(dfSql).all(...terms, opts.materialId)
    : db.prepare(dfSql).all(...terms)) as Array<{ term: string; n: number | bigint }>;
  const df = new Map<string, number>();
  for (const r of dfRows) df.set(String(r.term), Number(r.n));

  const hitTerms = terms.filter((t) => (df.get(t) ?? 0) > 0);
  if (hitTerms.length === 0) return likeFallback(db, q, limit, opts.materialId);

  // 2) 太常见的 term 单独不计分；但如果全是常见词，至少留最稀的那个
  let useful = hitTerms.filter((t) => (df.get(t) ?? 0) <= N * TUNE.maxDfRatio);
  if (useful.length === 0) {
    useful = [hitTerms.slice().sort((a, b) => (df.get(a) ?? 0) - (df.get(b) ?? 0))[0]];
  }

  // 3) 累加：每个块拿到 Σ idf
  const acc = new Map<number, { idf: number; matched: Set<string> }>();
  for (const t of useful) {
    const n = df.get(t) ?? 1;
    const idf = Math.log(1 + N / n);
    // 带了 materialId，就只在那一份资料里取候选块，否则会把别的资料的块也排进来
    const rows = (opts.materialId
      ? db
          .prepare(
            `SELECT ct.chunk_id AS chunk_id FROM chunk_terms ct
             JOIN chunks c ON c.id = ct.chunk_id
             WHERE ct.term = ? AND c.material_id = ? LIMIT ?`,
          )
          .all(t, opts.materialId, TUNE.perTermCap)
      : db
          .prepare("SELECT chunk_id FROM chunk_terms WHERE term = ? LIMIT ?")
          .all(t, TUNE.perTermCap)) as Array<{ chunk_id: number | bigint }>;
    for (const r of rows) {
      const id = Number(r.chunk_id);
      const cur = acc.get(id) ?? { idf: 0, matched: new Set<string>() };
      cur.idf += idf;
      cur.matched.add(t);
      acc.set(id, cur);
    }
  }
  if (acc.size === 0) return likeFallback(db, q, limit, opts.materialId);

  // 4) 只取最有希望的 60 块，再取正文算最终分
  const ids = [...acc.entries()]
    .sort((a, b) => b[1].idf - a[1].idf)
    .slice(0, TUNE.maxCandidates)
    .map(([id]) => id);

  const rows = db
    .prepare(
      `SELECT c.id, c.material_id, c.text, c.char_count, c.locator_kind, c.locator_value, m.name, m.rel
       FROM chunks c JOIN materials m ON m.id = c.material_id
       WHERE c.id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(...ids) as Array<Record<string, unknown>>;

  const hits = rows.map((r) => {
    const info = acc.get(Number(r.id))!;
    const coverage = info.matched.size / useful.length;
    const charCount = Math.max(1, Number(r.char_count));
    const lengthFactor = 1 / (1 + Math.log10(1 + charCount / TUNE.lengthNorm));
    const score = info.idf * (TUNE.coverageBase + TUNE.coverageWeight * coverage) * lengthFactor;
    return rowToHit(r, { score, matched: [...info.matched], coverage });
  });

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

/**
 * 兜底：一个 term 都没命中时（比如查单个汉字、查英文变形词），
 * 退回 LIKE 全表扫。这条不靠它拿分，只保证"搜了总有点反应"。
 */
function likeFallback(db: DatabaseSync, q: string, limit: number, materialId?: number): SearchHit[] {
  const raw = q.trim();
  if (raw.length < 2 || raw.length > 50) return [];
  const like = `%${raw.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = (
    materialId
      ? db
          .prepare(
            `SELECT c.id, c.material_id, c.text, c.char_count, c.locator_kind, c.locator_value, m.name, m.rel
             FROM chunks c JOIN materials m ON m.id = c.material_id
             WHERE c.text LIKE ? ESCAPE '\\' AND c.material_id = ?
             ORDER BY c.char_count ASC LIMIT ?`,
          )
          .all(like, materialId, limit)
      : db
          .prepare(
            `SELECT c.id, c.material_id, c.text, c.char_count, c.locator_kind, c.locator_value, m.name, m.rel
             FROM chunks c JOIN materials m ON m.id = c.material_id
             WHERE c.text LIKE ? ESCAPE '\\'
             ORDER BY c.char_count ASC LIMIT ?`,
          )
          .all(like, limit)
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => rowToHit(r, { score: 0.01, matched: [], coverage: 0 }));
}