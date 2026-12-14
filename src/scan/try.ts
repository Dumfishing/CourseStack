import { walk } from "./walk.js";

const root = process.argv[2] ?? ".";
const t0 = Date.now();
const files = await walk(root);
const ms = Date.now() - t0;

console.log(`共 ${files.length} 个文件，耗时 ${ms}ms`);

const byExt = new Map<string, number>();
for (const f of files) byExt.set(f.ext, (byExt.get(f.ext) ?? 0) + 1);
console.log([...byExt].map(([k, v]) => `${k}:${v}`).join("  "));

for (const f of files.slice(0, 3)) console.log(f);