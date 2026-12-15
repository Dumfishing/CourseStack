import { db } from "./client";
import { courses, materialChunks, materials, operations, reports, scheduleSlots, steps, runs, tasks } from "./schema";

// 清空（先清子表再清主表）
await db.delete(operations);
await db.delete(scheduleSlots);
await db.delete(reports);
await db.delete(steps);
await db.delete(runs);
await db.delete(tasks);
await db.delete(materialChunks);
await db.delete(materials);
await db.delete(courses);

const now = new Date().toISOString();

// ★ 注意：以前这里是 const c1 = crypto.randomUUID()，但插入课程时又各生成了一次，
//   导致 tasks.courseId 指向不存在的课程。现在 id 只生成一次，下面直接复用。
const c1 = crypto.randomUUID(); // 数据结构
const c2 = crypto.randomUUID(); // 计算机网络
const c3 = crypto.randomUUID(); // 高等数学
const c4 = crypto.randomUUID(); // 大学英语

await db.insert(courses).values([
  { id: c1, name: "数据结构", color: "#2F6FEB", createdAt: now },
  { id: c2, name: "计算机网络", color: "#E07B39", createdAt: now },
  { id: c3, name: "高等数学", color: "#3FA45B", createdAt: now },
  { id: c4, name: "大学英语", color: "#8B5CF6", createdAt: now },
]);

const mk = (
  courseId: string,
  title: string,
  ext: string,
  tag: string,
  content: string,
) => ({
  id: crypto.randomUUID(),
  courseId,
  title,
  folderId: "f-inbox",
  tag,
  ext,
  size: content.length,
  content,
  createdAt: now,
});

const seededMaterials = [
  mk(c1, "第3章 树与二叉树.pdf", "pdf", "课件",
    "本周作业：实现二叉树的前中后序遍历。截止时间周五 23:59。"),
  mk(c1, "第三周 课件-线性表.pptx", "pptx", "课件",
    "课堂练习：实现顺序表的插入与删除。"),
  mk(c1, "数据结构 作业要求.docx", "docx", "作业",
    "作业：实现二叉树遍历，提交实验报告，周五截止。"),
  mk(c1, "数据结构 复习提纲.pdf", "pdf", "复习",
    "树、图、排序三部分的要点汇总。"),
  mk(c2, "实验二 抓包分析.docx", "docx", "作业",
    "实验报告要求：截图不少于 5 张，下周一上课时提交。"),
  mk(c2, "计算机网络 复习提纲.pdf", "pdf", "复习",
    "覆盖第一到第六章，重点在传输层。"),
  mk(c3, "高数 第三周 习题.pdf", "pdf", "作业",
    "习题 3.1 到 3.12，下周二交。"),
  mk(c4, "英语作文模板.docx", "docx", "资料",
    "期末作文模板，考前背熟。"),
];
await db.insert(materials).values(seededMaterials);

// ★ 分块：资料问答读的是 material_chunks，不是 materials.content
const splitChunks = (text: string): string[] => {
  const parts = text.split(/(?<=[。！？])/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [text];
};
const seededChunks = seededMaterials.flatMap((m) =>
  splitChunks(m.content).map((text, i) => ({
    id: `${m.id}-${i}`,
    materialId: m.id,
    seq: i,
    text,
    label: `第${i + 1}段`,
    locatorKind: "para",
    locatorValue: i + 1,
  })),
);
await db.insert(materialChunks).values(seededChunks);

await db.insert(tasks).values([
  {
    id: crypto.randomUUID(), courseId: c1, materialId: null,
    title: "实验2 二叉树遍历", dueAt: "2026-11-12T23:59:00+08:00",
    status: "TODO", priority: 1, source: "manual", createdAt: now,
  },
  {
    id: crypto.randomUUID(), courseId: c1, materialId: null,
    title: "第4章习题", dueAt: "2026-11-15T23:59:00+08:00",
    status: "TODO", priority: 2, source: "manual", createdAt: now,
  },
  {
    id: crypto.randomUUID(), courseId: c2, materialId: null,
    title: "计网实验报告", dueAt: "2026-11-18T23:59:00+08:00",
    status: "TODO", priority: 3, source: "manual", createdAt: now,
  },
]);

console.log("✅ 插入 4 门课程 / 8 份资料 / 3 条作业");
