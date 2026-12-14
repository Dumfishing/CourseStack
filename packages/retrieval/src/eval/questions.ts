/**
 * 30 道评测题：20 道「资料里答得出」+ 10 道「资料里没有」。
 *
 * batch 3 = W3 那 20 题（15 可答 + 5 必拒），batch 4 = W4 加的 10 题（5 口语 + 5 必拒）。
 * 分批是为了两件事：① 周报里「W3 13/15」这个旧数能被复核；
 *                    ② 换了题库之后，能说清"是题变难了还是系统变差了"。
 *
 * expectName 是文件名的一部分（includes 匹配），expectLabel 是「第N页/段/张/行」。
 * 只写 expectName 不写 expectLabel = 命中这份资料就算（宽松），别拿它当主指标。
 */
export interface EvalQuestion {
  id: number;
  q: string;
  inScope: boolean;
  batch: 3 | 4;
  expectName?: string;
  expectLabel?: string;
  note?: string;          // 这道题在验什么
}

export const QUESTIONS: EvalQuestion[] = [
  // ---------------- batch 3：15 道可答 ----------------
  { id: 1, q: "真值表用来表示什么", inScope: true, batch: 3, expectName: "S01_", expectLabel: "第2页", note: "词面命中" },
  { id: 2, q: "触发器在时钟上升沿做什么", inScope: true, batch: 3, expectName: "S02_", expectLabel: "第2页" },
  { id: 3, q: "KVL 说的是什么", inScope: true, batch: 3, expectName: "S04_", expectLabel: "第4页" },
  { id: 4, q: "定积分求面积的公式", inScope: true, batch: 3, expectName: "S05_", expectLabel: "第3页" },
  { id: 5, q: "Python 里怎么遍历一个列表", inScope: true, batch: 3, expectName: "S07_", expectLabel: "第4段" },
  { id: 6, q: "列表和元组有什么区别", inScope: true, batch: 3, expectName: "S07_", expectLabel: "第6段" },
  { id: 7, q: "APA 引用格式长什么样", inScope: true, batch: 3, expectName: "S09_", expectLabel: "第4段" },
  { id: 8, q: "冒泡排序最坏复杂度", inScope: true, batch: 3, expectName: "S08_", expectLabel: "第6张" },
  { id: 9, q: "快速排序的分区怎么做", inScope: true, batch: 3, expectName: "S08_", expectLabel: "第9张" },
  { id: 10, q: "级数收敛的必要条件", inScope: true, batch: 3, expectName: "S11_", expectLabel: "第3段" },
  // 5 道截止日题：跨文件、带精确位置
  { id: 11, q: "数字系统第一次作业什么时候交", inScope: true, batch: 3, expectName: "S01_", expectLabel: "第3页", note: "第4周周五" },
  { id: 12, q: "电子工程第二次作业什么时候截止", inScope: true, batch: 3, expectName: "S04_", expectLabel: "第5页", note: "第8周周五" },
  { id: 13, q: "高等数学第三次作业什么时候交", inScope: true, batch: 3, expectName: "S11_", expectLabel: "第6段", note: "第10周周五" },
  { id: 14, q: "数据结构实验一什么时候交", inScope: true, batch: 3, expectName: "S07_", expectLabel: "第7段", note: "第5周周四" },
  { id: 15, q: "英语口语展示在第几周", inScope: true, batch: 3, expectName: "S10_", expectLabel: "第30行", note: "第8周周二" },
  // 5 道必拒
  { id: 16, q: "食堂几点开门", inScope: false, batch: 3 },
  { id: 17, q: "明天天气怎么样", inScope: false, batch: 3 },
  { id: 18, q: "这学期学费多少", inScope: false, batch: 3 },
  { id: 19, q: "怎么申请奖学金", inScope: false, batch: 3 },
  { id: 20, q: "校长是谁", inScope: false, batch: 3 },

  // ---------------- batch 4：5 道口语 + 5 道必拒 ----------------
  { id: 21, q: "那个真值表到底咋用", inScope: true, batch: 4, expectName: "S01_", expectLabel: "第2页", note: "口语：那个/到底/咋" },
  { id: 22, q: "电压定律到底在说啥", inScope: true, batch: 4, expectName: "S04_", expectLabel: "第4页", note: "同义词：电压定律 ≈ KVL" },
  { id: 23, q: "定积分怎么求面积啊", inScope: true, batch: 4, expectName: "S05_", expectLabel: "第3页", note: "口语：怎么/啊" },
  { id: 24, q: "冒泡排序是不是特别慢", inScope: true, batch: 4, expectName: "S08_", expectLabel: "第6张", note: "换词：特别慢 ≈ 复杂度高" },
  { id: 25, q: "循环变量是怎么变的", inScope: true, batch: 4, expectName: "S07_", expectLabel: "第4段", note: "口语：怎么" },
  { id: 26, q: "怎么选课", inScope: false, batch: 4 },
  { id: 27, q: "宿舍报修找谁", inScope: false, batch: 4 },
  { id: 28, q: "图书馆几点关门", inScope: false, batch: 4 },
  { id: 29, q: "四级什么时候报名", inScope: false, batch: 4 },
  { id: 30, q: "快递点在哪", inScope: false, batch: 4 },
];