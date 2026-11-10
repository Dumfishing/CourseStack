import { desc, eq } from "drizzle-orm";
import { ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { courses, operations, tasks } from "./db/schema";

export class ToolError extends Error {
  constructor(public code: string, message: string, public hint = "") {
    super(message);
  }
}

async function snapshot(tool: ToolName, args: any): Promise<any | null> {
  if (tool === "set_task_status" || tool === "delete_task") {
    const [row] = await db.select().from(tasks).where(eq(tasks.id, args.id));
    if (!row) throw new ToolError("NOT_FOUND", "作业不存在", args.id);
    return row;                                   // ★ 改之前的完整那一行
  }
  return null;                                    // 读操作、新建操作没有旧值
}

const impls: Record<ToolName, (args: any) => Promise<any>> = {
  list_courses: async () => ({ items: await db.select().from(courses) }),

  list_tasks: async () => ({
    items: await db.select().from(tasks).orderBy(desc(tasks.createdAt)),
  }),

  create_task: async (a) => {
    const id = crypto.randomUUID();
    await db.insert(tasks).values({
      id,
      courseId: a.courseId,
      title: a.title,
      dueAt: a.dueAt ?? null,
      priority: a.priority ?? 2,
      status: "TODO",
      source: "ai",
      createdAt: new Date().toISOString(),
    });
    return { taskId: id };
  },

  set_task_status: async (a) => {
    await db.update(tasks).set({ status: a.status }).where(eq(tasks.id, a.id));
    return { taskId: a.id, status: a.status };
  },

  delete_task: async (a) => {
    await db.delete(tasks).where(eq(tasks.id, a.id));
    return { taskId: a.id };
  },
};

const REVERTIBLE: Record<ToolName, boolean> = {
  list_courses: false,
  list_tasks: false,
  create_task: true,      
  set_task_status: true,  
  delete_task: true,      
};

export async function runTool(name: ToolName, rawArgs: unknown) {
  const def = ToolDefs[name];
  const parsed = def.args.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new ToolError(
      "INVALID_PARAM",
      "参数不合法",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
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

export async function revert(opId: string) {
  const [op] = await db.select().from(operations).where(eq(operations.id, opId));
  if (!op) throw new ToolError("NOT_FOUND", "操作记录不存在", opId);
  if (!op.revertible) throw new ToolError("CONFLICT", "该操作不可撤销", op.tool);
  if (op.revertedAt) throw new ToolError("CONFLICT", "这条已经撤销过了", op.revertedAt);

  const before = op.before ? JSON.parse(op.before) : null;
  const after = op.after ? JSON.parse(op.after) : null;

  switch (op.tool as ToolName) {
    case "create_task":
      await db.delete(tasks).where(eq(tasks.id, after.taskId));
      break;
    case "set_task_status":
      await db.update(tasks).set({ status: before.status }).where(eq(tasks.id, before.id));
      break;
    case "delete_task":
      await db.insert(tasks).values(before);
      break;
    default:
      throw new ToolError("CONFLICT", "该工具不支持撤销", op.tool);
  }

  await db.update(operations)
    .set({ revertedAt: new Date().toISOString() })
    .where(eq(operations.id, opId));

  return { reverted: true, tool: op.tool };
}