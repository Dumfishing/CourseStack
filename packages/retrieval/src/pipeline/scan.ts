/**
 * 端到端：扫目录 → 逐个解析 → 切块 → 入库。坏文件不崩，重跑不翻倍。
 *
 * `--reset` 只删"本次根目录下"的旧记录（按 abs 前缀），
 * 所以 scan-test 和 上课课件 可以各扫一次、互不影响。
 */
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { chunkBlocks } from "../chunk/chunk.js";
import { saveMaterial } from "../db/insert.js";
import { parseFile } from "../parse/index.js";
import { walk } from "../scan/walk.js";

export interface ScanOptions {
  reset?: boolean;
}

export interface ScanResult {
  total: number;
  ok: number;
  failed: number;
  chunks: number;
  ms: number;
}

export async function scan(db: DatabaseSync, root: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const t0 = Date.now();
  const absRoot = path.resolve(root);

  if (opts.reset) {
    const res = db
      .prepare("DELETE FROM materials WHERE substr(abs, 1, ?) = ?")
      .run(absRoot.length, absRoot);
    console.log(`--reset：删掉 ${Number(res.changes)} 份旧记录（${absRoot}）`);
  }

  const files = await walk(absRoot);
  if (files.length === 0) console.log(`⚠️ 这个目录里没有可解析的文件：${absRoot}`);

  let ok = 0;
  let failed = 0;
  let chunks = 0;

  for (const f of files) {
    const r = await parseFile(f.abs, f.ext);
    if (!r.ok) {
      saveMaterial(db, { entry: f, status: "failed", errorCode: r.code, errorMessage: r.message, chunks: [] });
      failed++;
      console.log(`⚠️ ${f.rel} [${r.code}] ${r.message}`);
      continue;
    }
    const cs = chunkBlocks(r.blocks);
    saveMaterial(db, { entry: f, status: "ok", chunks: cs });
    ok++;
    chunks += cs.length;
    console.log(`✅ ${f.rel}：${r.blocks.length} 块 → ${cs.length} 块`);
    const done = ok + failed;
    if (done % 50 === 0 || done === files.length) {
      const el = (Date.now() - t0) / 1000;
      const eta = done > 0 ? (el / done) * (files.length - done) : 0;
      console.log(`… 进度 ${done}/${files.length}（成功 ${ok} / 失败 ${failed}），已用 ${el.toFixed(0)}s，预计还需 ${eta.toFixed(0)}s`);
    }
  }

  return { total: files.length, ok, failed, chunks, ms: Date.now() - t0 };
}