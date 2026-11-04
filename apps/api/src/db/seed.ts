import { db } from "./client";
import { courses } from "./schema";

await db.delete(courses);

const now = new Date().toISOString();
await db.insert(courses).values([
  { id: crypto.randomUUID(), name: "数据结构",   color: "#2F6FEB", createdAt: now },
  { id: crypto.randomUUID(), name: "计算机网络", color: "#E07B39", createdAt: now },
]);

console.log("✅ 插入 2 门课程");