import { client, db } from "./client";
import { courses, materialChunks, materials, tasks } from "./schema";

// 建表语句：全部 IF NOT EXISTS，可重复执行
const DDL = [
  `CREATE TABLE IF NOT EXISTS courses (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    course_id   TEXT NOT NULL,
    material_id TEXT,
    title       TEXT NOT NULL,
    due_at      TEXT,
    status      TEXT NOT NULL DEFAULT 'TODO',
    priority    INTEGER NOT NULL DEFAULT 2,
    source      TEXT NOT NULL DEFAULT 'manual',
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS operations (
    id          TEXT PRIMARY KEY,
    tool        TEXT NOT NULL,
    before      TEXT,
    after       TEXT,
    revertible  INTEGER NOT NULL DEFAULT 1,
    reverted_at TEXT,
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
    id          TEXT PRIMARY KEY,
    input       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PLANNING',
    plan        TEXT NOT NULL,
    clarify     TEXT,
    created_at  TEXT NOT NULL,
    finished_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS steps (
    id          TEXT PRIMARY KEY,
    run_id      TEXT NOT NULL,
    idx         INTEGER NOT NULL,
    tool        TEXT NOT NULL,
    args        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PENDING',
    reason      TEXT,
    result      TEXT,
    error       TEXT,
    started_at  TEXT,
    finished_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS materials (
    id         TEXT PRIMARY KEY,
    course_id  TEXT NOT NULL,
    title      TEXT NOT NULL,
    folder_id  TEXT,
    tag        TEXT,
    ext        TEXT,
    size       INTEGER,
    content    TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS schedule_slots (
    id         TEXT PRIMARY KEY,
    task_id    TEXT NOT NULL,
    title      TEXT,
    start_at   TEXT NOT NULL,
    end_at     TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reports (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    from_at    TEXT NOT NULL,
    to_at      TEXT NOT NULL,
    course_ids TEXT,
    content    TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS material_chunks (
    id            TEXT PRIMARY KEY,
    material_id   TEXT NOT NULL,
    seq           INTEGER NOT NULL,
    text          TEXT NOT NULL,
    label         TEXT NOT NULL,
    locator_kind  TEXT,
    locator_value INTEGER
  )`,
];

/** 启动时确保表结构存在（幂等） */
export async function ensureSchema() {
  for (const sql of DDL) {
    await client.execute(sql);
  }
}

/** 首次启动（库里没有课程）时写入演示数据，保证打开就有东西可看 */
export async function seedIfEmpty() {
  const rows = await db.select().from(courses);
  if (rows.length > 0) return false;

  const now = new Date().toISOString();
  const c1 = crypto.randomUUID();
  const c2 = crypto.randomUUID();

  await db.insert(courses).values([
    { id: c1, name: "数据结构", color: "#2F6FEB", createdAt: now },
    { id: c2, name: "计算机网络", color: "#E07B39", createdAt: now },
  ]);

  // ★ 资料种子：没有它 search_materials 永远是空结果
  const mk = (courseId: string, title: string, ext: string, tag: string, content: string) => ({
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
  ];
  await db.insert(materials).values(seededMaterials);

  // ★ 分块：资料问答走的是 material_chunks，不是 materials.content。
  //   新装环境还没扫描过，不补这一步的话 /api/ask 会一直「资料里没有找到相关内容」。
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
      title: "实验2 二叉树遍历", dueAt: "2026-12-12T23:59:00+08:00",
      status: "TODO", priority: 1, source: "manual", createdAt: now,
    },
    {
      id: crypto.randomUUID(), courseId: c1, materialId: null,
      title: "第4章习题", dueAt: "2026-12-15T23:59:00+08:00",
      status: "TODO", priority: 2, source: "manual", createdAt: now,
    },
    {
      id: crypto.randomUUID(), courseId: c2, materialId: null,
      title: "计网实验报告", dueAt: "2026-12-18T23:59:00+08:00",
      status: "TODO", priority: 3, source: "manual", createdAt: now,
    },
  ]);

  return true;
}
