import { stat } from "node:fs/promises";
import { parseFile } from "../parse/index.js";
import { walk } from "../scan/walk.js";
import { chunkBlocks } from "./chunk.js";
import { locatorLabel } from "../parse/types.js";

const root = process.argv[2] ?? "D:\\xueqi\\samples";
// 第二个参数控制跑几份；不传还是 3 份取样，传 0 表示全跑
const limitArg = Number.parseInt(process.argv[3] ?? "3", 10);
const take = Number.isNaN(limitArg) ? 3 : limitArg > 0 ? limitArg : Infinity;

async function main(): Promise<void> {
  // walk 读不到目录会静默返回 []，所以先 stat 一次，把"路径不存在"
  // 和"目录里没文件"分开报 —— 否则传个文件路径进来只会看到空输出 + 退出码 0
  const rootStat = await stat(root).catch(() => null);
  if (!rootStat) {
    console.error(`路径不存在：${root}`);
    process.exitCode = 2;
    return;
  }

  const files = await walk(root);
  if (!files.length) {
    console.error(`没有找到可处理的文件：${root}`);
    process.exitCode = 1;
    return;
  }

  for (const f of files.slice(0, take)) {
    const r = await parseFile(f.abs, f.ext);
    if (!r.ok) {
      // message 一起打出来，不然 ENCRYPTED 和 NO_TEXT_LAYER 看着一模一样
      console.log(`⚠️ ${f.rel} [${r.code}] ${r.message}`);
      continue;
    }
    const cs = chunkBlocks(r.blocks);
    const chars = r.blocks.reduce((n, b) => n + b.text.length, 0);
    console.log(`${f.rel}: ${r.blocks.length} 块 → ${cs.length} 块，原文 ${chars} 字`);
    for (const c of cs.slice(0, 2)) {
      console.log(`  #${c.seq} ${locatorLabel(c.locator)}：${c.text.slice(0, 30)}…`);
    }
  }
}

await main();
