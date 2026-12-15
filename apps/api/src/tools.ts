import { asc, desc, eq } from "drizzle-orm";
import { ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { courses, materialChunks, materials, reports, operations, scheduleSlots, tasks } from "./db/schema";

export class ToolError extends Error {
  constructor(public code: string, message: string, public hint = "") {
    super(message);
  }
}

/* ===================== 公共小工具 ===================== */

async function getMaterial(id: string) {
  if (String(id).startsWith("$step")) {
    throw new ToolError(
      "NOT_FOUND",
      "上一步没有查到匹配的资料（结果为空），所以这一步无法执行",
      "可以换个更短的关键词重试",
    );
  }
  const [m] = await db.select().from(materials).where(eq(materials.id, id));
  if (!m) throw new ToolError("NOT_FOUND", "找不到这份资料", "可能已经被删掉了，刷新看看");
  return m;
}

async function assertCourse(courseId: string) {
  const [c] = await db.select().from(courses).where(eq(courses.id, courseId));
  if (!c) throw new ToolError("NOT_FOUND", "找不到这门课程", "");
  return c;
}

async function assertTask(taskId: string) {
  // 未解析的 $stepN 占位符：说明上一步没查到结果，给一句人话而不是「作业 $step0 不存在」
  if (String(taskId).startsWith("$step")) {
    throw new ToolError(
      "NOT_FOUND",
      "上一步没有查到匹配的作业（结果为空），所以这一步无法执行",
      "可以换个更短的关键词重试，或先在「作业」页确认标题",
    );
  }
  const [t] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!t) throw new ToolError("NOT_FOUND", "找不到这条作业", "");
  return t;
}

/** 宽松匹配：整串 → 空格分词 → 二元组覆盖率 → 单字覆盖率（应对词序不同 / 少字） */
function looseMatch(hay: string, q: string): boolean {
  if (hay.includes(q)) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.some((tk) => hay.includes(tk))) return true;
  const grams: string[] = [];
  for (let i = 0; i < q.length - 1; i++) grams.push(q.slice(i, i + 2));
  if (grams.length) {
    const hit = grams.filter((g) => hay.includes(g)).length;
    if (hit / grams.length >= 0.5) return true;
  }
  const chars = Array.from(new Set(q.replace(/\s+/g, "")));
  if (chars.length) {
    const hit = chars.filter((c) => hay.includes(c)).length;
    if (hit / chars.length >= 0.7) return true;
  }
  return false;
}

/** 执行前拍快照：只存「回滚需要的全部字段」 */
async function snapshot(tool: ToolName, args: any): Promise<any | null> {
  switch (tool) {
    case "move_material": {
      const m = await getMaterial(args.materialId);
      // 三个字段都要存，少一个就回不去
      return { id: m.id, courseId: m.courseId, folderId: m.folderId };
    }
    case "rename_material": {
      const m = await getMaterial(args.materialId);
      return { id: m.id, title: m.title };
    }
    case "delete_material": {
      const m = await getMaterial(args.materialId);
      const chunks = await db
        .select()
        .from(materialChunks)
        .where(eq(materialChunks.materialId, m.id));
      return { material: { ...m }, chunks };
    }
    case "delete_task": {
      // 删除是整行移除，撤销时要整行插回去
      const t = await assertTask(args.taskId);
      return { ...t };
    }
    case "set_task_status": {
      const t = await assertTask(args.taskId);
      return { id: t.id, status: t.status };
    }
    case "update_task": {
      const t = await assertTask(args.taskId);
      // 只改 dueAt / title / priority / courseId 这几个字段，快照也只存这几个
      return {
        id: t.id,
        dueAt: t.dueAt,
        title: t.title,
        priority: t.priority,
        courseId: t.courseId,
      };
    }
    case "rename_course": {
      const c = await assertCourse(args.courseId);
      return { id: c.id, name: c.name };
    }
    case "delete_course": {
      const c = await assertCourse(args.courseId);
      return { ...c };
    }
    case "update_schedule_slot": {
      const [s] = await db.select().from(scheduleSlots).where(eq(scheduleSlots.id, args.slotId));
      if (!s) throw new ToolError("NOT_FOUND", "找不到这个日程", "");
      return { id: s.id, startAt: s.startAt, endAt: s.endAt, title: s.title };
    }
    case "delete_schedule_slot": {
      const [s] = await db.select().from(scheduleSlots).where(eq(scheduleSlots.id, args.slotId));
      if (!s) throw new ToolError("NOT_FOUND", "找不到这个日程", "");
      return { ...s };
    }
    case "delete_report": {
      const [r] = await db.select().from(reports).where(eq(reports.id, args.reportId));
      if (!r) throw new ToolError("NOT_FOUND", "找不到这份报告", "");
      return { ...r };
    }
    default:
      return null; // 新建类操作只需要 after 里的 id，不需要旧值
  }
}

/* ===================== 11 个工具的实现 ===================== */

const impls: Record<ToolName, (args: any) => Promise<any>> = {
  list_courses: async () => ({ items: await db.select().from(courses) }),

  add_course: async (a) => {
    const name = String(a.name ?? "").trim();
    if (!name) throw new ToolError("INVALID_PARAM", "课程名不能为空", "");
    const all = await db.select().from(courses);
    const exist = all.find((c) => c.name === name);
    if (exist) throw new ToolError("CONFLICT", `课程「${name}」已经存在`, exist.id);
    const id = crypto.randomUUID();
    await db.insert(courses).values({
      id,
      name,
      color: null,
      createdAt: new Date().toISOString(),
    });
    return { courseId: id, name };
  },

  rename_course: async (a) => {
    const [c] = await db.select().from(courses).where(eq(courses.id, a.courseId));
    if (!c) throw new ToolError("NOT_FOUND", "找不到这门课程", "");
    const name = String(a.name ?? "").trim();
    if (!name) throw new ToolError("INVALID_PARAM", "课程名不能为空", "");
    const all = await db.select().from(courses);
    if (all.some((x) => x.name === name && x.id !== c.id)) {
      throw new ToolError("CONFLICT", `课程「${name}」已经存在`, "");
    }
    await db.update(courses).set({ name }).where(eq(courses.id, c.id));
    return { courseId: c.id, name };
  },

  delete_course: async (a) => {
    const [c] = await db.select().from(courses).where(eq(courses.id, a.courseId));
    if (!c) throw new ToolError("NOT_FOUND", "找不到这门课程", "");
    const usedM = (await db.select().from(materials)).some((m) => m.courseId === c.id);
    const usedT = (await db.select().from(tasks)).some((t) => t.courseId === c.id);
    if (usedM || usedT) {
      throw new ToolError("CONFLICT", `课程「${c.name}」下还有资料或作业，不能删除`, "先把它们移走或删掉");
    }
    await db.delete(courses).where(eq(courses.id, c.id));
    return { courseId: c.id, name: c.name };
  },

  search_materials: async (a) => {
    const q = String(a.q ?? "").trim();
    const tokens = q.split(/\s+/).filter(Boolean);
    const ext = String(a.ext ?? "").toLowerCase().replace(/^\./, "");

    const rows = await db.select().from(materials);
    const cs = await db.select().from(courses);
    const nameOf = (id: string) => cs.find((c) => c.id === id)?.name ?? "";

    const items = rows.filter((m) => {
      if (a.courseId && m.courseId !== a.courseId) return false;
      if (ext && String(m.ext ?? "").toLowerCase() !== ext) return false;
      if (tokens.length === 0) return true;
      // 任一词命中标题 / 正文 / 课程名（支持词序不同的宽松匹配）
      const hay = `${m.title} ${String(m.content ?? "")} ${nameOf(m.courseId)}`;
      return tokens.some((t) => looseMatch(hay, t));
    });

    return { count: items.length, items };
  },

  read_material_text: async (a) => {
    const m = await getMaterial(a.materialId);
    const maxChars = Number(a.maxChars ?? 4000);
    return { id: m.id, title: m.title, text: String(m.content ?? "").slice(0, maxChars) };
  },

  extract_todos: async (a) => {
    const ids: string[] = a.materialIds ?? [];
    const todos = [];
    for (const id of ids) {
      const m = await getMaterial(id); // 不存在就抛 NOT_FOUND
      todos.push({
        materialId: m.id,
        title: m.title,
        excerpt: String(m.content ?? "").slice(0, 120),
      });
    }
    return { count: todos.length, todos };
  },

  list_tasks: async (a) => {
    const cs = await db.select().from(courses);
    const nameOf = (id: string) => cs.find((c) => c.id === id)?.name ?? "";
    const q = String(a.q ?? "").trim();
    const items = (await db.select().from(tasks))
      .filter((t) => {
        if (a.courseId && t.courseId !== a.courseId) return false;
        if (a.status && t.status !== a.status) return false;
        if (q && !looseMatch(`${t.title} ${nameOf(t.courseId)}`, q)) return false;
        return true;
      })
      .map((t) => ({
        id: t.id,
        title: t.title,
        courseId: t.courseId,
        courseName: nameOf(t.courseId),
        status: t.status,
        priority: t.priority,
        dueAt: t.dueAt,
        materialId: t.materialId,
      }));
    return { count: items.length, items };
  },

  create_task: async (a) => {
    await assertCourse(a.courseId); // ★ 课程必须真实存在，否则脏值会入库
    const id = crypto.randomUUID();
    await db.insert(tasks).values({
      id,
      courseId: a.courseId,
      materialId: a.materialId ?? null,
      title: a.title,
      dueAt: a.dueAt ?? null,
      priority: a.priority ?? 2,
      status: "TODO",
      source: "ai",
      createdAt: new Date().toISOString(),
    });
    return { taskId: id, title: a.title, courseId: a.courseId, dueAt: a.dueAt ?? null, priority: a.priority ?? 2 };
  },

  delete_task: async (a) => {
    await assertTask(a.taskId);
    await db.delete(tasks).where(eq(tasks.id, a.taskId));
    return { taskId: a.taskId };
  },

  set_task_status: async (a) => {
    const t = await assertTask(a.taskId);
    await db.update(tasks).set({ status: a.status }).where(eq(tasks.id, a.taskId));
    return { taskId: t.id, status: a.status };
  },

  update_task: async (a) => {
    const t = await assertTask(a.taskId);
    const patch: { dueAt?: string; title?: string; priority?: number; courseId?: string } = {};
    if (a.dueAt !== undefined) patch.dueAt = a.dueAt;
    if (a.title !== undefined) patch.title = a.title;
    if (a.priority !== undefined) patch.priority = a.priority;
    if (a.courseId !== undefined) {
      await assertCourse(a.courseId);
      patch.courseId = a.courseId;
    }
    await db.update(tasks).set(patch).where(eq(tasks.id, a.taskId));
    return {
      taskId: t.id,
      title: patch.title ?? t.title,
      dueAt: patch.dueAt ?? t.dueAt,
      priority: patch.priority ?? t.priority,
      courseId: patch.courseId ?? t.courseId,
    };
  },

  move_material: async (a) => {
    await getMaterial(a.materialId);
    if (a.courseId) await assertCourse(a.courseId); // ★ 目标课程必须存在
    const patch: { courseId?: string; folderId?: string } = {};
    if (a.courseId) patch.courseId = a.courseId;
    if (a.folderId) patch.folderId = a.folderId;
    if (Object.keys(patch).length === 0) {
      throw new ToolError("INVALID_PARAM", "folderId 和 courseId 至少给一个", "");
    }
    await db.update(materials).set(patch).where(eq(materials.id, a.materialId));
    const m = await getMaterial(a.materialId);
    return { materialId: m.id, courseId: m.courseId, folderId: m.folderId };
  },

  rename_material: async (a) => {
    const m = await getMaterial(a.materialId);
    await db.update(materials).set({ title: a.title }).where(eq(materials.id, a.materialId));
    return { materialId: m.id, title: a.title };
  },

  delete_material: async (a) => {
    const m = await getMaterial(a.materialId);
    await db.delete(materialChunks).where(eq(materialChunks.materialId, m.id));
    await db.delete(materials).where(eq(materials.id, m.id));
    return { materialId: m.id };
  },

  list_schedule_slots: async (a) => {
    const rows = await db.select().from(scheduleSlots).orderBy(asc(scheduleSlots.startAt));
    const fromMs = a.from ? new Date(a.from).getTime() : -Infinity;
    const toMs = a.to ? new Date(a.to).getTime() : Infinity;
    const items = rows
      .filter((s) => {
        const sMs = new Date(s.startAt).getTime();
        const eMs = new Date(s.endAt).getTime();
        if (Number.isFinite(fromMs) && eMs <= fromMs) return false;
        if (Number.isFinite(toMs) && sMs >= toMs) return false;
        return true;
      })
      .map((s) => ({
        id: s.id,
        taskId: s.taskId,
        title: s.title,
        startAt: s.startAt,
        endAt: s.endAt,
      }));
    return { count: items.length, items };
  },

  create_schedule_slot: async (a) => {
    await assertTask(a.taskId);
    if (a.endAt <= a.startAt) {
      throw new ToolError("INVALID_PARAM", "endAt 必须晚于 startAt", "");
    }
    const id = crypto.randomUUID();
    await db.insert(scheduleSlots).values({
      id,
      taskId: a.taskId,
      title: a.title ?? null,
      startAt: a.startAt,
      endAt: a.endAt,
      createdAt: new Date().toISOString(),
    });
    return { slotId: id, taskId: a.taskId, title: a.title ?? null, startAt: a.startAt, endAt: a.endAt };
  },

  update_schedule_slot: async (a) => {
    const [s] = await db.select().from(scheduleSlots).where(eq(scheduleSlots.id, a.slotId));
    if (!s) throw new ToolError("NOT_FOUND", "找不到这个日程", "");
    const startAt = a.startAt ?? s.startAt;
    const endAt = a.endAt ?? s.endAt;
    if (endAt <= startAt) throw new ToolError("INVALID_PARAM", "结束时间必须晚于开始时间", "");
    const patch: { startAt?: string; endAt?: string; title?: string } = {};
    if (a.startAt !== undefined) patch.startAt = a.startAt;
    if (a.endAt !== undefined) patch.endAt = a.endAt;
    if (a.title !== undefined) patch.title = a.title;
    await db.update(scheduleSlots).set(patch).where(eq(scheduleSlots.id, s.id));
    return { slotId: s.id, startAt, endAt, title: patch.title ?? s.title };
  },

  delete_schedule_slot: async (a) => {
    const [s] = await db.select().from(scheduleSlots).where(eq(scheduleSlots.id, a.slotId));
    if (!s) throw new ToolError("NOT_FOUND", "找不到这个日程", "");
    await db.delete(scheduleSlots).where(eq(scheduleSlots.id, s.id));
    return { slotId: s.id };
  },

  generate_report: async (a) => {
    const rows = await db.select().from(tasks).orderBy(desc(tasks.createdAt));
    const scoped = a.courseIds?.length
      ? rows.filter((t) => a.courseIds.includes(t.courseId))
      : rows;
    const pending = scoped.filter((t) => t.status !== "DONE");

    const dateCn = (iso?: string | null) => {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    };

    const lines = [
      `# ${a.kind === "review" ? "复习清单" : "周报"}`,
      `区间：${dateCn(a.from)} ~ ${dateCn(a.to)}`,
      `共 ${scoped.length} 条作业，未完成 ${pending.length} 条`,
      "",
      ...pending.map(
        (t) => `- [${t.priority === 1 ? "高" : t.priority === 2 ? "中" : "低"}] ${t.title}${t.dueAt ? `（截止 ${dateCn(t.dueAt)}）` : ""}`,
      ),
    ];

    const id = crypto.randomUUID();
    await db.insert(reports).values({
      id,
      kind: a.kind,
      fromAt: a.from,
      toAt: a.to,
      courseIds: JSON.stringify(a.courseIds ?? []),
      content: lines.join("\n"),
      createdAt: new Date().toISOString(),
    });
    return { reportId: id, summary: `${pending.length} 条未完成` };
  },

  list_reports: async () => {
    const rows = await db.select().from(reports).orderBy(desc(reports.createdAt));
    return {
      count: rows.length,
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        fromAt: r.fromAt,
        toAt: r.toAt,
        createdAt: r.createdAt,
      })),
    };
  },

  delete_report: async (a) => {
    const [r] = await db.select().from(reports).where(eq(reports.id, a.reportId));
    if (!r) throw new ToolError("NOT_FOUND", "找不到这份报告", "");
    await db.delete(reports).where(eq(reports.id, r.id));
    return { reportId: r.id };
  },
};

/* ===================== 可撤销标记 ===================== */

const REVERTIBLE: Record<ToolName, boolean> = {
  list_courses: false,
  add_course: true,
  rename_course: true,
  delete_course: true,
  search_materials: false,
  read_material_text: false,
  extract_todos: false,
  list_tasks: false,
  create_task: true,
  delete_task: true,
  set_task_status: true,
  update_task: true,
  move_material: true,
  rename_material: true,
  delete_material: true,
  list_schedule_slots: false,
  create_schedule_slot: true,
  update_schedule_slot: true,
  delete_schedule_slot: true,
  generate_report: true,
  list_reports: false,
  delete_report: true,
};

/* ===================== 统一入口 ===================== */

export async function runTool(name: ToolName, rawArgs: unknown) {
  const def = ToolDefs[name];
  if (!def) throw new ToolError("INVALID_PARAM", `未知工具 ${name}`, "");

  const parsed = def.args.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    console.error("[tool validation]", name, parsed.error.issues);
    throw new ToolError("INVALID_PARAM", "参数写法不太对", "检查后重试，或者换个说法再让 AI 试一次");
  }

  const args = parsed.data as any;
  const before = def.readonly ? null : await snapshot(name, args);
  const result = await impls[name](args);

  let opId: string | null = null;
  if (!def.readonly) {
    opId = crypto.randomUUID();
    await db.insert(operations).values({
      id: opId,
      tool: name,
      before: before ? JSON.stringify(before) : null,
      after: JSON.stringify(result),
      revertible: REVERTIBLE[name] ? 1 : 0,
      revertedAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  return { ok: true, data: { ...result, opId } };
}

/* ===================== 撤销 ===================== */

export async function revert(opId: string) {
  const [op] = await db.select().from(operations).where(eq(operations.id, opId));
  if (!op) throw new ToolError("NOT_FOUND", "找不到这条操作记录", "");
  if (!op.revertible) throw new ToolError("CONFLICT", "这一步不支持撤销", "");
  if (op.revertedAt) throw new ToolError("CONFLICT", "这条已经撤销过了", "");

  const before = op.before ? JSON.parse(op.before) : null;
  const after = op.after ? JSON.parse(op.after) : null;

  switch (op.tool as ToolName) {
    case "add_course": {
      const cid = after.courseId;
      const [usedM] = await db.select().from(materials).where(eq(materials.courseId, cid)).limit(1);
      const [usedT] = await db.select().from(tasks).where(eq(tasks.courseId, cid)).limit(1);
      if (usedM || usedT) {
        throw new ToolError("CONFLICT", "课程下已经有资料或作业了，先清掉再撤销", "");
      }
      await db.delete(courses).where(eq(courses.id, cid));
      break;
    }
    case "rename_course":
      await db.update(courses).set({ name: before.name }).where(eq(courses.id, before.id));
      break;
    case "delete_course":
      await db.insert(courses).values(before);
      break;
    case "create_task":
      await db.delete(tasks).where(eq(tasks.id, after.taskId));
      break;
    case "delete_task":
      // before 存了整行，原样插回去（包括 id / createdAt / source）
      await db.insert(tasks).values(before);
      break;
    case "set_task_status":
      await db.update(tasks).set({ status: before.status }).where(eq(tasks.id, before.id));
      break;
    case "update_task":
      await db
        .update(tasks)
        .set({
          dueAt: before.dueAt,
          title: before.title,
          priority: before.priority,
          courseId: before.courseId,
        })
        .where(eq(tasks.id, before.id));
      break;
    case "move_material":
      // 把课程和文件夹都还原（before 里存了全部字段）
      await db
        .update(materials)
        .set({ courseId: before.courseId, folderId: before.folderId })
        .where(eq(materials.id, before.id));
      break;
    case "rename_material":
      await db.update(materials).set({ title: before.title }).where(eq(materials.id, before.id));
      break;
    case "delete_material":
      if (before?.material) await db.insert(materials).values(before.material);
      if (Array.isArray(before?.chunks) && before.chunks.length) {
        await db.insert(materialChunks).values(before.chunks);
      }
      break;
    case "create_schedule_slot":
      await db.delete(scheduleSlots).where(eq(scheduleSlots.id, after.slotId));
      break;
    case "update_schedule_slot":
      await db
        .update(scheduleSlots)
        .set({ startAt: before.startAt, endAt: before.endAt, title: before.title })
        .where(eq(scheduleSlots.id, before.id));
      break;
    case "delete_schedule_slot":
      await db.insert(scheduleSlots).values(before);
      break;
    case "generate_report":
      await db.delete(reports).where(eq(reports.id, after.reportId));
      break;
    case "delete_report":
      await db.insert(reports).values(before);
      break;
    default:
      throw new ToolError("CONFLICT", "这一步不支持撤销", "");
  }

  await db
    .update(operations)
    .set({ revertedAt: new Date().toISOString() })
    .where(eq(operations.id, opId));

  return { reverted: true, tool: op.tool };
}
