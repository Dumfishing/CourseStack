/**
 * pnpm scan "<目录>" [--reset]
 *
 * D2 / W3-D2 会在这里加三行：扫完顺手重建索引（见 W3 清单 §3 的最后一步）。
 * 现在先不加：chunk_terms 表和 search/build.ts 都还没有。
 */
import { openDb } from "../db/db.js";
import { scan } from "./scan.js";
import { rebuildIndex } from "../search/build.js";

const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith("--"));
const reset = args.includes("--reset");


if (!root) {
  console.error('用法：pnpm scan "<目录>" [--reset]');
  process.exit(1);
}

const db = openDb();
const r = await scan(db, root, { reset });
const idx = rebuildIndex(db);

const materials = Number((db.prepare("SELECT count(*) AS n FROM materials").get() as any)?.n ?? 0);
const chunks = Number((db.prepare("SELECT count(*) AS n FROM chunks").get() as any)?.n ?? 0);

console.log("");
console.log(`本次：${r.total} 份，成功 ${r.ok}，失败 ${r.failed}，切出 ${r.chunks} 块，${r.ms}ms`);
console.log(`库里：materials=${materials}  chunks=${chunks}`);
console.log(`索引：${idx.rows} 行 / ${idx.terms} 个词`);
db.close();