import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { FileEntry, FileKind } from "./types.js";

const EXT_MAP: Record<string, FileKind> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".pptx": "pptx",
  ".txt": "txt",
};

const SKIP_DIRS = new Set([
  "node_modules",".git", ".cache",
  "$RECYCLE.BIN", "System Volume Information",
]);

export interface WalkOptions {
  maxDepth?: number;   // 默认 6
  maxFiles?: number;   // 默认 2000
  maxSize?: number;    // 默认 50MB
}

/** 目录进不去就返回空数组，让调用方少一层 try */
async function readDirSafe(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

export async function walk(root: string, opts: WalkOptions = {}): Promise<FileEntry[]> {
  const maxDepth = opts.maxDepth ?? 6;
  const maxFiles = opts.maxFiles ?? 2000;
  const maxSize = opts.maxSize ?? 50 * 1024 * 1024;

  // 传进来的可能是一个文件（调单份文档时最常用），也可能是写错的路径。
  // 以前两种都走 readdir → 抛 ENOTDIR → 被 readDirSafe 当成空目录，
  // 调用方只看到空数组，完全分不清"路径不对"和"目录里真没文件"。
  const rootStat = await stat(root).catch(() => null);
  if (!rootStat) return [];                 // 路径不存在：返回空，由调用方报错
  if (rootStat.isFile()) {
    const kind = EXT_MAP[path.extname(root).toLowerCase()];
    if (!kind || rootStat.size > maxSize) return [];
    return [{
      rel: path.basename(root),
      abs: root,
      ext: kind,
      size: rootStat.size,
      mtimeMs: rootStat.mtimeMs,
    }];
  }

  const out: FileEntry[] = [];

  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth || out.length >= maxFiles) return;
    const entries = await readDirSafe(dir);   // 没权限的目录是空数组，不中断整批
    for (const e of entries) {
      if (out.length >= maxFiles) return;
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        await visit(abs, depth + 1);
        continue;
      }

      if (!e.isFile()) continue;    // 软链/junction 跳过，顺带避开死循环
      const kind = EXT_MAP[path.extname(e.name).toLowerCase()];
      if (!kind) continue;
      try {
        const st = await stat(abs);
        if (st.size > maxSize) continue;
        out.push({
          rel: path.relative(root, abs).split(path.sep).join("/"),
          abs,
          ext: kind,
          size: st.size,
          mtimeMs: st.mtimeMs,
        });
      } catch {
        // 单个文件失败不影响整批
      }
    }
  }

  await visit(root, 0);
  return out;
}