import { parseDocx } from "./docx.js";
import { locatorLabel } from "./types.js";

for (const abs of process.argv.slice(2)) {
  const r = await parseDocx(abs);
  if (!r.ok) {
    console.log(`⚠️ ${r.meta.name}：[${r.code}] ${r.message}`);
    continue;
  }
  console.log(`✅ ${r.meta.name}：${r.blocks.length} 段`);
  for (const b of r.blocks.slice(0, 3)) {
    console.log(`  ${locatorLabel(b.locator)}（${b.text.length} 字）：${b.text.slice(0, 40)}`);
  }
}