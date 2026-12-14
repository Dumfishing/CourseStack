import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseFile } from "../parse/index.js";
import { walk } from "../scan/walk.js";
import { chunkBlocks } from "./chunk.js";
import { locatorLabel } from "../parse/types.js";

const argv = process.argv.slice(2);
const flags = argv.filter((a) => a.startsWith("--"));
const positional = argv.filter((a) => !a.startsWith("--"));

const root = positional[0] ?? "D:\\xueqi\\samples";
// 份数：不传还是 3 份取样，传 0 表示全跑
const limitArg = Number.parseInt(positional[1] ?? "3", 10);
const take = Number.isNaN(limitArg) ? 3 : limitArg > 0 ? limitArg : Infinity;

/** --all：每块打印全文，而不是前 30 字 */
const printAll = flags.includes("--all");
/** --json[=目录]：把「解析结果 + 分块结果」原样写成 JSON，默认 data/chunks */
const jsonFlag = flags.find((a) => a === "--json" || a.startsWith("--json="));
const jsonDir = jsonFlag?.split("=")[1] || "data/chunks";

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

  if (jsonFlag) await mkdir(jsonDir, { recursive: true });

  for (const f of files.slice(0, take)) {
    const r = await parseFile(f.abs, f.ext);
    const cs = r.ok ? chunkBlocks(r.blocks) : [];

    // 失败也要落盘：入库时要记 status=failed，别让"这份为什么没进库"变成悬案
    if (jsonFlag) {
      const payload = {
        file: {
          rel: f.rel,
          abs: f.abs,
          ext: f.ext,
          size: f.size,
          mtimeMs: f.mtimeMs,
        },
        parse: r.ok
          ? { ok: true, kind: r.kind, blocks: r.blocks }
          : { ok: false, code: r.code, message: r.message },
        chunks: cs,
      };
      const outPath = path.join(jsonDir, `${path.basename(f.rel, path.extname(f.rel))}.json`);
      await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
      console.log(`💾 ${outPath}`);
    }

    if (!r.ok) {
      // message 一起打出来，不然 ENCRYPTED 和 NO_TEXT_LAYER 看着一模一样
      console.log(`⚠️ ${f.rel} [${r.code}] ${r.message}`);
      continue;
    }

    const chars = r.blocks.reduce((n, b) => n + b.text.length, 0);
    console.log(`${f.rel}: ${r.blocks.length} 块 → ${cs.length} 块，原文 ${chars} 字`);
    const shown = printAll ? cs : cs.slice(0, 2);
    for (const c of shown) {
      const text = printAll ? c.text : `${c.text.slice(0, 30)}…`;
      console.log(`  #${c.seq} ${locatorLabel(c.locator)}：${text}`);
    }
    if (!printAll && cs.length > shown.length) {
      console.log(`  …还有 ${cs.length - shown.length} 块（加 --all 看全文，或 --json 导出）`);
    }
  }
}

await main();