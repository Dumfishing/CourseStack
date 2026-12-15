/**
 * 目录扫描 → 解析 → 切块 → 直接写入主库（materials + material_chunks）。
 *
 * 为什么不复用 retrieval 的 pipeline/scan.ts：那一层依赖 node:sqlite 的 DatabaseSync，
 * Electron 33 内置 Node 20 跑不了。这里只复用「纯计算」的 walk / parseFile / chunkBlocks，
 * 落库改走主库的 @libsql/client（异步 drizzle），因此开发态和打包版行为一致。
 */
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
// 必须先于 pdfjs 注入 DOMMatrix/ImageData/Path2D stub（见该文件注释）
import "./pdf-polyfill.js";
import { db } from "../db/client";
import { courses, materials, materialChunks } from "../db/schema";
import { walk } from "@xueqi/retrieval/src/scan/walk";
import { parseFile } from "@xueqi/retrieval/src/parse/index";
import { chunkBlocks } from "@xueqi/retrieval/src/chunk/chunk";
import { locatorLabel } from "@xueqi/retrieval/src/parse/types";

export interface ScanDirOptions {
  courseId?: string;
  maxFiles?: number;
}

export interface ScanDirResult {
  root: string;
  total: number;
  ok: number;
  failed: number;
  chunks: number;
  courseId: string;
  failures: { name: string; code: string; message: string }[];
}

function materialIdFor(abs: string): string {
  return `scan-${createHash("sha1").update(abs).digest("hex").slice(0, 16)}`;
}

export async function scanDir(rootInput: string, opts: ScanDirOptions = {}): Promise<ScanDirResult> {
  const root = path.resolve(rootInput);
  const st = await stat(root).catch(() => null);
  if (!st) throw new Error("目录或文件不存在");

  // 归属课程：显式指定 > 一级子目录名匹配课程名 > 第一门课
  const allCourses = await db.select().from(courses);
  if (!allCourses.length) throw new Error("请先创建一门课程，再扫描资料");

  const explicit = opts.courseId;
  if (explicit && !allCourses.some((c) => c.id === explicit)) {
    throw new Error(`课程 ${explicit} 不存在`);
  }
  const defaultCourseId = explicit ?? allCourses[0].id;

  /** 按一级子目录名找课程：demo-materials/计算机网络/xx.docx → 计算机网络 */
  const courseFor = (abs: string): string => {
    if (explicit) return explicit!;
    const seg = path.relative(root, abs).split(/[\\/]/);
    if (seg.length >= 2) {
      const folder = seg[0].trim();
      const hit =
        allCourses.find((c) => c.name === folder) ??
        allCourses.find((c) => folder.includes(c.name) || c.name.includes(folder));
      if (hit) return hit.id;
    }
    return defaultCourseId;
  };

  const files = await walk(root, { maxFiles: opts.maxFiles ?? 500 });
  const failures: ScanDirResult["failures"] = [];
  let ok = 0;
  let chunks = 0;

  for (const f of files) {
    const r = await parseFile(f.abs, f.ext);
    if (!r.ok) {
      failures.push({ name: f.rel, code: r.code, message: r.message });
      continue;
    }

    const cs = chunkBlocks(r.blocks);
    const matId = materialIdFor(f.abs);
    const createdAt = new Date().toISOString();

    // 幂等：同一路径重扫覆盖，旧分块先删
    await db.delete(materialChunks).where(eq(materialChunks.materialId, matId));
    await db.delete(materials).where(eq(materials.id, matId));
    await db.insert(materials).values({
      id: matId,
      courseId: courseFor(f.abs),
      title: path.basename(f.abs),
      folderId: path.relative(root, path.dirname(f.abs)) || null,
      tag: f.ext,
      ext: f.ext,
      size: f.size,
      content: cs.map((c) => c.text).join("\n\n").slice(0, 200000),
      createdAt,
    });
    if (cs.length) {
      await db.insert(materialChunks).values(
        cs.map((c, i) => ({
          id: `${matId}-${i}`,
          materialId: matId,
          seq: i,
          text: c.text,
          label: locatorLabel(c.locator),
          locatorKind: c.locator.kind,
          locatorValue: c.locator.value,
        })),
      );
    }
    ok++;
    chunks += cs.length;
  }

  return {
    root,
    total: files.length,
    ok,
    failed: failures.length,
    chunks,
    courseId: defaultCourseId,
    failures,
  };
}
