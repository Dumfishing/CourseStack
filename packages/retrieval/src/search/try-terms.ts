/** D1 的验收脚本：看 term 切得对不对（不连数据库） */
import { extractTerms, uniqueTerms } from "./terms.js";

const cases: Array<[string, string[]]> = [
  ["循环结构", ["循环", "环结", "结构"]],
  ["循环，结构", ["循环", "结构"]],              // 标点是分隔符，不产生"环结"
  ["KVL 是什么？", ["kvl"]],                       // "是" "什么" 都是虚词
  ["What is Kirchhoff's voltage law?", ["kirchhoff", "voltage", "law"]],
  ["the a an of", []],
  ["ＫＶＬ（全角）", ["kvl", "全角"]],
  ["第3章 循环结构", ["第", "章", "循环", "环结", "结构"]],
];

let bad = 0;
for (const [input, want] of cases) {
  const got = extractTerms(input);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "✅" : "❌"} ${JSON.stringify(input)}`);
  console.log(`   got  ${JSON.stringify(got)}`);
  if (!ok) console.log(`   want ${JSON.stringify(want)}`);
}

console.log(`\n${cases.length - bad}/${cases.length} 通过`);
console.log(`同一块去重后：${JSON.stringify(uniqueTerms("循环结构 循环结构 循环"))}`);
if (bad > 0) process.exit(1);