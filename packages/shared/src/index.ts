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

export const ToolName = z.enum([
  "list_courses",
  "list_tasks",
  "create_task",
  "set_task_status",
  "delete_task",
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
    readonly: true, requiresConfirm: false,
    args: z.object({}),
    describe: () => "读取课程列表",
  },
  list_tasks: {
    readonly: true, requiresConfirm: false,
    args: z.object({}),
    describe: () => "读取作业清单",
  },
  create_task: {
    readonly: false, requiresConfirm: false,
    args: CreateTaskInput,
    describe: (a: any) => `新建作业「${a.title ?? ""}」`,
  },
  set_task_status: {
    readonly: false, requiresConfirm: false,
    args: z.object({ id: z.string(), status: TaskStatus }),
    describe: (a: any) => `把作业状态改为 ${a.status}`,
  },
  delete_task: {
    readonly: false, requiresConfirm: true,
    args: z.object({ id: z.string() }),
    describe: () => "删除一条作业（需确认）",
  },
};