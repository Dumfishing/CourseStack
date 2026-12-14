import { safePath } from "./safe-path.js";

const root = "D:\\xueqi\\samples";
const cases = [
  "..\\..\\Windows\\win.ini",
  "C:\\Windows\\win.ini",
  "正常讲义.pdf",
  "",
  "D:\\XUEQI\\SAMPLES\\正常讲义.pdf",
  "..\\samples2\\a.pdf",
  ".",
];

for (const c of cases) {
  try {
    console.log(`✅ 放行 [${c || "(空)"}] -> ${safePath(root, c)}`);
  } catch (e) {
    console.log(`⛔ 拒绝 [${c || "(空)"}] ${(e as Error).message}`);
  }
}