/** pnpm parse "<任意文件>" —— 按扩展名自动选解析器，只看块数和前 3 块 */
import path from "node:path";
import { parseFile } from "./index.js";
import { locatorLabel } from "./types.js";
import type { FileKind } from "./types.js";

const abs = process.argv[2];
if (!abs) {
  console.error('用法：pnpm parse "<文件>"');
  process.exit(1);
}
const ext = path.extname(abs).toLowerCase().replace(".", "") as FileKind;

const t0 = performance.now();
const r = await parseFile(abs, ext);
const ms = Number((performance.now() - t0).toFixed(1));

if (!r.ok) {
  console.log(`失败 [${r.code}] ${path.basename(abs)}：${r.message}  (${ms}ms)`);
  process.exit(2);
}
console.log(`成功 ${path.basename(abs)}：${r.blocks.length} 块，${ms}ms`);
for (const b of r.blocks.slice(0, 3)) {
  console.log(`  ${locatorLabel(b.locator)}（${b.text.length} 字）：${b.text.replace(/\n/g, " ").slice(0, 50)}`);
}