import "dotenv/config";
import express from "express";
import cors from "cors";
import { eq, desc } from "drizzle-orm";
import { CreateTaskInput, PatchTaskInput, ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { courses, tasks, operations } from "./db/schema";
import { runTool, revert, ToolError } from "./tools";
import { askAgent } from "./agent";

const app = express();
app.use(cors());
app.use(express.json());

const fail = (res: any, status: number, code: string, message: string, hint = "") =>
  res.status(status).json({ ok: false, error: { code, message, hint } });

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>有谱</title></head><body style="font-family:system-ui;padding:40px;line-height:1.9">
<h1>✅ 后端已启动</h1>
<p><a href="/api/health">/api/health</a> <a href="/api/courses">/api/courses</a> <a href="/api/tasks">/api/tasks</a></p>
</body></html>`);
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, data: { name: "有谱", version: "0.1.0", time: new Date().toISOString() } });
});

app.get("/api/courses", async (_req, res) => {
  const rows = await db.select().from(courses);
  res.json({ ok: true, data: rows });
});

app.get("/api/tasks", async (_req, res) => {
  const rows = await db.select().from(tasks).orderBy(desc(tasks.createdAt));
  res.json({ ok: true, data: rows });
});

app.post("/api/tasks", async (req, res) => {
  const parsed = CreateTaskInput.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, "INVALID_PARAM", "参数不合法",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const id = crypto.randomUUID();
  await db.insert(tasks).values({
    id,
    courseId: parsed.data.courseId,
    title: parsed.data.title,
    dueAt: parsed.data.dueAt ?? null,
    priority: parsed.data.priority ?? 2,
    status: "TODO",
    source: "manual",
    createdAt: new Date().toISOString(),
  });
  const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
  res.status(201).json({ ok: true, data: row });
});

// ===== 工具层 =====
app.get("/api/tools", (_req, res) => {
  const list = (Object.keys(ToolDefs) as ToolName[]).map((n) => ({
    name: n,
    readonly: ToolDefs[n].readonly,
    requiresConfirm: ToolDefs[n].requiresConfirm,
    describe: ToolDefs[n].describe({}),
  }));
  res.json({ ok: true, data: list });
});

app.post("/api/tools/:name", async (req, res) => {
  const name = req.params.name as ToolName;
  if (!(name in ToolDefs)) return fail(res, 404, "NOT_FOUND", "工具不存在", name);
  try {
    res.json(await runTool(name, req.body));
  } catch (e) {
    const err = e as ToolError;
    const status = err.code === "NOT_FOUND" ? 404 : err.code === "CONFLICT" ? 409 : 400;
    fail(res, status, err.code, err.message, err.hint);
  }
});

app.get("/api/operations", async (_req, res) => {
  const rows = await db.select().from(operations).orderBy(desc(operations.createdAt));
  res.json({ ok: true, data: rows });
});

app.post("/api/operations/:id/revert", async (req, res) => {
  try {
    res.json({ ok: true, data: await revert(req.params.id) });
  } catch (e) {
    const err = e as ToolError;
    const status = err.code === "NOT_FOUND" ? 404 : 409;
    fail(res, status, err.code, err.message, err.hint);
  }
});

app.post("/api/agent/ask", async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text) return fail(res, 400, "INVALID_PARAM", "text 不能为空");
  try {
    res.json({ ok: true, data: await askAgent(text) });
  } catch (e) {
    fail(res, 502, "TOOL_FAILED", "模型调用失败", String((e as Error).message).slice(0, 200));
  }
});

app.patch("/api/tasks/:id", async (req, res) => {
  const parsed = PatchTaskInput.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, "INVALID_PARAM", "参数不合法",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  await db.update(tasks).set(parsed.data).where(eq(tasks.id, req.params.id));
  const [row] = await db.select().from(tasks).where(eq(tasks.id, req.params.id));
  if (!row) return fail(res, 404, "NOT_FOUND", "作业不存在", req.params.id);
  res.json({ ok: true, data: row });
});

app.use((_req, res) => {
  fail(res, 404, "NOT_FOUND", "接口不存在");
});

const port = 8787;
app.listen(port, "127.0.0.1", () => {
  console.log("");
  console.log("  ✅ 后端已启动");
  console.log(`     网页:http://127.0.0.1:${port}`);
  console.log(`     作业:http://127.0.0.1:${port}/api/tasks`);
  console.log("");
});