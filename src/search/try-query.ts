/** pnpm qtest —— 口语清洗的 4 条验收（不连数据库） */
import { cleanQuery } from "./query.js";

const cases: Array<[string, string]> = [
  ["那个真值表到底咋用", "真值表用"],
  ["电压定律到底在说啥", "电压定律在说啥"],
  ["请问怎么申请奖学金", "申请奖学金"],
  ["KVL", "KVL"],
];

let bad = 0;
for (const [input, want] of cases) {
  const got = cleanQuery(input);
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? "✅" : "❌"} ${input}  →  ${JSON.stringify(got)}${ok ? "" : `（期望 ${JSON.stringify(want)}）`}`);
}
console.log(`\n${cases.length - bad}/${cases.length} 通过`);
if (bad > 0) process.exit(1);