import { parsePdf } from "../parse/pdf.js";

for (const abs of process.argv.slice(2)) {
  const r = await parsePdf(abs);
  if (r.ok) {
    console.log(`✅ ${r.meta.name}：${r.blocks.length} 块`);
  } else {
    console.log(`⚠️ ${r.meta.name}：[${r.code}] ${r.message}`);
  }
}
