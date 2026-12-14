import { walk } from "../scan/walk.js";
import { parseFile } from "../parse/index.js";
import { chunkBlocks } from "../chunk/chunk.js";
import { openDb, DB_PATH } from "./db.js";
import { saveMaterial } from "./insert.js";

const root = process.argv[2] ?? "D:\\xueqi\\samples";
const db = openDb();
const files = await walk(root);

for (const f of files) {
  const r = await parseFile(f.abs, f.ext);
  if (!r.ok) {
    saveMaterial(db, { entry: f, status: "failed", errorCode: r.code, errorMessage: r.message, chunks: [] });
    console.log(`⚠️ ${f.rel} [${r.code}]`);
    continue;
  }
  const cs = chunkBlocks(r.blocks);
  saveMaterial(db, { entry: f, status: "ok", chunks: cs });
  console.log(`✅ ${f.rel}：${r.blocks.length} 块 → ${cs.length} 块`);
}

const m = db.prepare("SELECT count(*) AS n FROM materials").get();
const c = db.prepare("SELECT count(*) AS n FROM chunks").get();
console.log(`DB: ${DB_PATH}`);
console.log(`materials=${Number(m?.n ?? 0)}  chunks=${Number(c?.n ?? 0)}`);
db.close();