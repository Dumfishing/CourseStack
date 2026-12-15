import { z } from "zod";

export const TaskStatus = z.enum(["TODO", "DOING", "DONE"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export interface Course {
  id: string;
  name: string;
  color: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  courseId: string;
  materialId: string | null;
  title: string;
  dueAt: string | null;
  status: TaskStatus;
  priority: number;
  source: string;
  createdAt: string;
}

export interface Material {
  id: string;
  courseId: string;
  title: string;
  folderId: string | null;
  size: number | null;
  createdAt: string;
}

export interface ScheduleSlot {
  id: string;
  taskId: string;
  title: string | null;
  startAt: string;
  endAt: string;
  createdAt: string;
}

export interface Report {
  id: string;
  kind: string;
  fromAt: string;
  toAt: string;
  content: string;
  createdAt: string;
}

export const CreateTaskInput = z.object({
  courseId: z.string().min(1),
  title: z.string().min(1).max(80),
  dueAt: z.string().optional(),
  priority: z.number().int().min(1).max(3).optional(),
});

export const PatchTaskInput = z.object({
  title: z.string().min(1).max(80).optional(),
  status: TaskStatus.optional(),
  priority: z.number().int().min(1).max(3).optional(),
});

/**
 * 工具清单（唯一真源）。
 * 共 11 个：8 个基础工具 + list_tasks / delete_task / set_task_status。
 * 注意：agent.ts 的工具列表、prompt 里的工具清单都从这里生成，改这里就够了。
 */
export const ToolName = z.enum([
  "list_courses",
  "add_course",
  "search_materials",
  "read_material_text",
  "extract_todos",
  "list_tasks",
  "create_task",
  "delete_task",
  "set_task_status",
  "update_task",
  "move_material",
  "rename_material",
  "delete_material",
  "list_schedule_slots",
  "create_schedule_slot",
  "generate_report",
]);
export type ToolName = z.infer<typeof ToolName>;

export interface ToolDef {
  readonly: boolean;
  requiresConfirm: boolean;
  args: z.ZodTypeAny;
  describe: (a: any) => string;
}

export const ToolDefs: Record<ToolName, ToolDef> = {
  list_courses: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({}),
    describe: () => "读取课程列表",
  },

  add_course: {
    readonly: false,
    requiresConfirm: false,
    args: z.object({ name: z.string().min(1).max(40) }),
    describe: (a: any) => `新增课程「${a?.name ?? ""}」`,
  },

  search_materials: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({
      q: z.string().optional(),
      courseId: z.string().optional(),
      tag: z.string().optional(),
      ext: z.string().optional(),
    }),
    describe: (a: any) => `搜索资料${a?.q ? `「${a.q}」` : ""}`,
  },

  read_material_text: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({
      materialId: z.string(),
      maxChars: z.number().int().max(8000).default(4000),
    }),
    describe: () => "读取资料正文",
  },

  extract_todos: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({ materialIds: z.array(z.string()).min(1).max(10) }),
    describe: (a: any) => `从 ${a?.materialIds?.length ?? 0} 份资料中抽取作业`,
  },

  list_tasks: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({
      courseId: z.string().optional(),
      status: TaskStatus.optional(),
      q: z.string().optional(),
    }),
    describe: (a: any) =>
      `列出作业${a?.q ? `「${a.q}」` : ""}${a?.status ? `（${a.status}）` : ""}`,
  },

  create_task: {
    readonly: false,
    requiresConfirm: false,
    args: CreateTaskInput,
    describe: (a: any) => `新建作业「${a?.title ?? ""}」`,
  },

  delete_task: {
    readonly: false,
    requiresConfirm: true,
    args: z.object({ taskId: z.string().min(1) }),
    describe: (a: any) => `删除作业 ${a?.taskId ?? ""}`,
  },

  set_task_status: {
    readonly: false,
    requiresConfirm: false,
    args: z.object({ taskId: z.string().min(1), status: TaskStatus }),
    describe: (a: any) => `把作业状态改为 ${a?.status ?? ""}`,
  },

  update_task: {
    readonly: false,
    requiresConfirm: false,
    args: z
      .object({
        taskId: z.string().min(1),
        dueAt: z.string().optional(),
        title: z.string().min(1).max(80).optional(),
        priority: z.number().int().min(1).max(3).optional(),
      })
      .refine(
        (a) => a.dueAt !== undefined || a.title !== undefined || a.priority !== undefined,
        { message: "dueAt / title / priority 至少要给一个" },
      ),
    describe: (a: any) =>
      a?.dueAt
        ? `改作业：截止 ${a.dueAt}`
        : a?.title
          ? `改作业：标题「${a.title}」`
          : a?.priority
            ? `改作业：优先级 ${a.priority}`
            : "改作业（截止时间 / 标题 / 优先级）",
  },

  move_material: {
    readonly: false,
    requiresConfirm: true,
    args: z.object({
      materialId: z.string(),
      folderId: z.string().optional(),
      courseId: z.string().optional(),
    }),
    describe: (a: any) => `移动资料到 ${a?.folderId ?? a?.courseId ?? "指定位置"}`,
  },

  rename_material: {
    readonly: false,
    requiresConfirm: false,
    args: z.object({
      materialId: z.string().min(1),
      title: z.string().min(1).max(120),
    }),
    describe: (a: any) => `把资料改名为「${a?.title ?? ""}」`,
  },

  delete_material: {
    readonly: false,
    requiresConfirm: true,
    args: z.object({ materialId: z.string().min(1) }),
    describe: (a: any) => `删除资料 ${a?.materialId ?? ""}`,
  },

  list_schedule_slots: {
    readonly: true,
    requiresConfirm: false,
    args: z.object({
      from: z.string().optional(),
      to: z.string().optional(),
    }),
    describe: () => "查看日程安排",
  },

  create_schedule_slot: {
    readonly: false,
    requiresConfirm: true,
    args: z.object({
      taskId: z.string(),
      startAt: z.string(),
      endAt: z.string(),
      title: z.string().optional(),
    }),
    describe: (a: any) => `为作业安排 ${String(a?.startAt ?? "").slice(5, 16).replace("T", " ")}`,
  },

  generate_report: {
    readonly: false,
    requiresConfirm: false,
    args: z.object({
      kind: z.enum(["weekly", "review"]),
      from: z.string(),
      to: z.string(),
      courseIds: z.array(z.string()).default([]),
    }),
    describe: (a: any) => `生成${a?.kind === "review" ? "复习清单" : "周报"}`,
  },
};
