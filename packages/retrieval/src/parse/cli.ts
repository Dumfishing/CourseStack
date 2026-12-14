import { parsePdf } from "./pdf.js";
import { locatorLabel } from "./types.js";

const abs = process.argv[2];
if (!abs) {
  console.error('用法: pnpm pdf "<文件.pdf>"');
  process.exit(1);
}

const t0 = Date.now();
const r = await parsePdf(abs);
const ms = Date.now() - t0;

if (!r.ok) {
  console.log(`失败 [${r.code}] ${r.meta.name}: ${r.message}`);
  process.exit(2);
}
console.log(`共 ${r.blocks.length} 块，耗时 ${ms}ms`);
for (const b of r.blocks.slice(0, 3)) {
  console.log(`${locatorLabel(b.locator)}（${b.text.length} 字）：${b.text.slice(0, 40)}`);
}
