import { realpathSync } from "node:fs";
import path from "node:path";

export function safePath(root: string, p: string): string {
  const realRoot = realpathSync.native(root);
  const abs = path.resolve(realRoot, p);
  const norm = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);

  if (norm(abs) === norm(realRoot)) return abs;          // p 为空 / "."：放行 root 本身
  if (!norm(abs).startsWith(norm(realRoot)+path.sep )) {
    throw new Error(`路径越界，拒绝访问: ${p}`);
  }
  return abs;
}