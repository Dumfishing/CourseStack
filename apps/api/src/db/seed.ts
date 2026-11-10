import { db } from "./client";
import { courses, tasks } from "./schema";

await db.delete(courses);
await db.delete(tasks);

const now = new Date().toISOString();
const c1 = crypto.randomUUID();
const c2 = crypto.randomUUID();

await db.insert(courses).values([
  { id: crypto.randomUUID(), name: "数据结构",   color: "#2F6FEB", createdAt: now },
  { id: crypto.randomUUID(), name: "计算机网络", color: "#E07B39", createdAt: now },
]);

await db.insert(tasks).values([
  { id: crypto.randomUUID(), courseId: c1, materialId: null, title: "实验2 二叉树遍历",
    dueAt: "2026-11-12T23:59:00+08:00", status: "TODO", priority: 1, source: "manual", createdAt: now },
  { id: crypto.randomUUID(), courseId: c1, materialId: null, title: "第4章习题",
    dueAt: "2026-11-15T23:59:00+08:00", status: "TODO", priority: 2, source: "manual", createdAt: now },
  { id: crypto.randomUUID(), courseId: c2, materialId: null, title: "计网实验报告",
    dueAt: "2026-11-18T23:59:00+08:00", status: "TODO", priority: 3, source: "manual", createdAt: now },
]);

console.log("✅ 插入 2 门课程");