import "dotenv/config";
import express from "express";
import path from "node:path";
import cors from "cors";
import { eq, and, desc, asc } from "drizzle-orm";
import { CreateTaskInput, PatchTaskInput, ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { courses, tasks, operations, runs, steps, materials, materialChunks, scheduleSlots, reports } from "./db/schema";
import { runTool, revert, ToolError } from "./tools";
import { askAgent, makePlan, askMaterial } from "./agent";
import { ensureSchema, seedIfEmpty } from "./db/bootstrap";
import { scanDir } from "./scan/scan-dir";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(process.cwd(), "public")));

const fail = (res: any, status: number, code: string, message: string, hint = "") =>
  res.status(status).json({ ok: false, error: { code, message, hint } });

/** 把模型 SDK 的英文报错翻成用户能看懂的话 */
function friendlyLlmMessage(e: unknown): { message: string; hint: string } {
  const raw = e instanceof Error ? e.message : String(e);
  if (/missing credentials|api ?key|unauthorized|invalid.*key|401|403/i.test(raw)) {
    return { message: "还没有配置模型密钥", hint: "在后端 .env 里填写 LLM_API_KEY 后重启服务" };
  }
  if (/timeout|etimedout|aborted/i.test(raw)) {
    return { message: "模型响应超时", hint: "稍后再试一次" };
  }
  if (/fetch failed|econnrefused|enotfound|eai_again|socket|network/i.test(raw)) {
    return { message: "连不上模型服务", hint: "检查网络，或 .env 里的 LLM_BASE_URL" };
  }
  if (/计划格式不合法|模型没有返回合法 ?JSON|模型多次返回不合格计划|模型编造了不存在的工具|参数不合法/.test(raw)) {
    return { message: "AI 这次生成的计划不太对", hint: "换个说法再试一次，或把要求写得更具体一点" };
  }
  if (/[\u4e00-\u9fa5]/.test(raw)) {
    // 已经是我们自己的中文提示（比如计划格式不合法），保留原文
    return { message: raw.slice(0, 160), hint: "可以换个说法再试一次" };
  }
  return { message: "模型调用失败", hint: "稍后再试；若一直失败，检查 .env 里的模型配置" };
}

/** 扫描目录时的常见错误翻译 */
function friendlyScanMessage(e: unknown): { message: string; hint: string } {
  const raw = e instanceof Error ? e.message : String(e);
  if (/ENOENT|no such file|not exist/i.test(raw)) {
    return { message: "找不到这个文件夹", hint: "检查路径是否写对，或换一个文件夹" };
  }
  if (/EACCES|EPERM|permission/i.test(raw)) {
    return { message: "没有权限读取这个文件夹", hint: "换一个文件夹，或以管理员身份运行" };
  }
  if (/ENOTDIR/i.test(raw)) {
    return { message: "路径不是文件夹", hint: "填一个文件夹路径，而不是某个文件" };
  }
  return { message: "这个文件夹扫描失败了", hint: "确认路径存在，里面是 PDF / Word / PPT / TXT 文件" };
}

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>课栈</title></head><body style="font-family:system-ui;padding:40px;line-height:1.9">
<h1>✅ 后端已启动</h1>
<p><a href="/api/health">/api/health</a> <a href="/api/courses">/api/courses</a> <a href="/api/tasks">/api/tasks</a> <a href="/api/runs">/api/runs</a></p>
</body></html>`);
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, data: { name: "课栈", version: "0.1.0", time: new Date().toISOString() } });
});

app.get("/api/courses", async (_req, res) => {
  const rows = await db.select().from(courses);
  res.json({ ok: true, data: rows });
});

// ===== 资料列表（不含正文，省流量）=====
app.get("/api/materials", async (req, res) => {
  const rows = await db.select().from(materials);
  const courseId = typeof req.query.courseId === "string" ? req.query.courseId : "";
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const filtered = rows.filter((m) => {
    if (courseId && m.courseId !== courseId) return false;
    if (q) {
      const hay = `${m.title} ${m.tag ?? ""} ${String(m.content ?? "").slice(0, 400)}`;
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  res.json({
    ok: true,
    data: filtered.map((m) => ({
      id: m.id,
      courseId: m.courseId,
      title: m.title,
      ext: m.ext,
      tag: m.tag,
      size: m.size,
      preview: String(m.content ?? "").slice(0, 160),
      createdAt: m.createdAt,
    })),
  });
});

// ===== 单份资料正文 =====
app.get("/api/materials/:id", async (req, res) => {
  const [m] = await db.select().from(materials).where(eq(materials.id, req.params.id));
  if (!m) return fail(res, 404, "NOT_FOUND", "资料不存在", "");
  res.json({ ok: true, data: m });
});

// ===== 某份资料的分块（乙的解析结果，带定位标签）=====
app.get("/api/materials/:id/chunks", async (req, res) => {
  const rows = await db
    .select()
    .from(materialChunks)
    .where(eq(materialChunks.materialId, req.params.id))
    .orderBy(asc(materialChunks.seq));
  res.json({ ok: true, data: rows });
});

// ===== 日程列表 =====
app.get("/api/slots", async (_req, res) => {
  const rows = await db.select().from(scheduleSlots).orderBy(asc(scheduleSlots.startAt));
  res.json({ ok: true, data: rows });
});

// ===== 日程导出 .ics（可导入日历 / 手机）=====
app.get("/api/slots.ics", async (_req, res) => {
  const rows = await db.select().from(scheduleSlots).orderBy(asc(scheduleSlots.startAt));
  const allTasks = await db.select().from(tasks);
  const titleOf = (taskId: string) => allTasks.find((t) => t.id === taskId)?.title ?? "";

  const fmtIcs = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  };
  const escText = (s: string) =>
    String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CourseStack//课栈//ZH",
    "CALSCALE:GREGORIAN",
  ];
  for (const s of rows) {
    const start = fmtIcs(s.startAt);
    const end = fmtIcs(s.endAt);
    if (!start || !end) continue;
    const summary = s.title || titleOf(s.taskId) || "课栈日程";
    lines.push(
      "BEGIN:VEVENT",
      `UID:${s.id}@coursestack`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").split(".")[0]}Z`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${escText(summary)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");

  res
    .type("text/calendar")
    .setHeader("Content-Disposition", 'attachment; filename="coursestack-schedule.ics"')
    .send(lines.join("\r\n"));
});

// ===== 报告列表 =====
app.get("/api/reports", async (_req, res) => {
  const rows = await db.select().from(reports).orderBy(desc(reports.createdAt));
  res.json({ ok: true, data: rows });
});

// ===== 资料内问答（带引用）=====
app.post("/api/ask", async (req, res) => {
  const question = String(req.body?.question ?? "").trim();
  if (!question) return fail(res, 400, "INVALID_PARAM", "先输入要问的问题");
  const materialId = typeof req.body?.materialId === "string" ? req.body.materialId : undefined;
  try {
    res.json({ ok: true, data: await askMaterial(question, materialId) });
  } catch (e) {
    const f = friendlyLlmMessage(e);
    fail(res, 502, "LLM_UNAVAILABLE", `资料问答暂时不可用：${f.message}`, f.hint);
  }
});

app.get("/api/tasks", async (_req, res) => {
  const rows = await db.select().from(tasks).orderBy(desc(tasks.createdAt));
  res.json({ ok: true, data: rows });
});

app.post("/api/tasks", async (req, res) => {
  const parsed = CreateTaskInput.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, "INVALID_PARAM", "填写的内容不合法", "检查课程、标题、截止时间、优先级是否填写正确");
  }
  // 工具层 create_task 会校验课程存在，这个手动接口也要对齐，避免脏数据
  const [course] = await db.select().from(courses).where(eq(courses.id, parsed.data.courseId));
  if (!course) return fail(res, 404, "NOT_FOUND", "课程不存在", "");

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

// ===== 目录扫描（开发态与打包版共用，不依赖 node:sqlite）=====
app.post("/api/scan", async (req, res) => {
  const root = String(req.body?.root ?? "").trim();
  if (!root) return fail(res, 400, "INVALID_PARAM", "先填写要扫描的文件夹路径");
  const courseId = typeof req.body?.courseId === "string" && req.body.courseId ? req.body.courseId : undefined;
  try {
    res.json({ ok: true, data: await scanDir(root, { courseId }) });
  } catch (e) {
    const f = friendlyScanMessage(e);
    fail(res, 400, "SCAN_FAILED", f.message, f.hint);
  }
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

// ===== 操作历史与撤销 =====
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

// ===== 单步执行（保留） =====
app.post("/api/agent/ask", async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text) return fail(res, 400, "INVALID_PARAM", "先说一句话");
  try {
    res.json({ ok: true, data: await askAgent(text) });
  } catch (e) {
    const f = friendlyLlmMessage(e);
    fail(res, 502, "LLM_UNAVAILABLE", `模型调用暂时不可用：${f.message}`, f.hint);
  }
});

// ===== 多步计划：只出计划，不执行 =====
app.post("/api/agent/plan", async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text) return fail(res, 400, "INVALID_PARAM", "先说一句话");
  try {
    res.json({ ok: true, data: await makePlan(text) });
  } catch (e) {
    const f = friendlyLlmMessage(e);
    fail(res, 502, "LLM_UNAVAILABLE", `计划生成暂时不可用：${f.message}`, f.hint);
  }
});

// ===== 计划落库（仍未执行） =====
app.post("/api/runs", async (req, res) => {
  const plan = req.body?.plan;
  const input = String(req.body?.input ?? "");
  if (!plan?.steps?.length) return fail(res, 400, "INVALID_PARAM", "计划内容是空的", "先让 AI 生成一份计划再试");

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.insert(runs).values({
    id: runId,
    input,
    status: "AWAITING_CONFIRM",
    plan: JSON.stringify(plan),
    clarify: plan.clarify?.length ? JSON.stringify(plan.clarify) : null,
    createdAt: now,
    finishedAt: null,
  });

  for (let i = 0; i < plan.steps.length; i++) {
    const s = plan.steps[i];
    await db.insert(steps).values({
      id: crypto.randomUUID(),
      runId,
      idx: i + 1,
      tool: s.tool,
      args: JSON.stringify(s.args ?? {}),
      status: "PENDING",
      reason: s.reason ?? null,
      result: null,
      error: null,
      startedAt: null,
      finishedAt: null,
    });
  }

  res.status(201).json({ ok: true, data: { runId, steps: plan.steps.length } });
});

// ===== 执行内核：逐步执行，遇到"需确认"的步骤就挂起 =====
type ExecStep = {
  stepId: string;
  idx: number;
  tool: string;
  status: string;
  result: unknown;
  error: string | null;
};

type ExecResult = {
  runId: string;
  status: string;
  done: number;
  failed: number;
  error: string | null;
  awaiting: { stepId: string; idx: number; tool: string; args: unknown; reason: string } | null;
  steps: ExecStep[];
};

/* ===================== $stepN 占位符解析 =====================
 *
 * 为什么需要：模型规划时看不到数据库，不知道「数据结构」在库里是哪个 id。
 * 所以计划里写 "$step0"，执行时用第 0 步的结果替换成真实 id。
 *
 * 约束：只能引用「自己之前」且「已有结果」的步骤；解析不到就原样保留，
 *      让工具报 NOT_FOUND——保留可辨识的痕迹，比静默降级好排查。
 */

/** 从某步结果里取一组 id（给 materialIds 这类数组字段） */
function idsOf(data: any): string[] {
  if (!data) return [];
  if (Array.isArray(data)) return data.flatMap(idsOf);
  if (Array.isArray(data.items)) return data.items.map((x: any) => x?.id).filter(Boolean);
  if (Array.isArray(data.todos)) return data.todos.map((x: any) => x?.materialId).filter(Boolean);
  return [];
}

/** 从某步结果里取一个 id；key 用来处理 courseId 这种「要的是课程」的字段 */
function oneId(data: any, key?: string): string | undefined {
  if (!data) return undefined;
  if (Array.isArray(data)) return oneId(data[0], key);
  if (key === "courseId") {
    // 课程列表：items[].id；搜索结果：items[].courseId（这批资料属于哪门课）
    if (Array.isArray(data.items) && data.items[0]?.courseId) return String(data.items[0].courseId);
    if (data.courseId) return String(data.courseId);
  }
  if (Array.isArray(data.items) && data.items[0]?.id) return String(data.items[0].id);
  for (const k of ["id", "taskId", "slotId", "reportId", "materialId"]) {
    if (data[k]) return String(data[k]);
  }
  return undefined;
}

/** 把一步 args 里的 "$stepN" 换成真实值 */
function resolveStepArgs(raw: any, results: Map<number, unknown>, selfIdx: number): any {
  const refOf = (token: string): any => {
    const n = Number(token.slice(5)); // "$step".length === 5
    if (!Number.isInteger(n) || n >= selfIdx) return undefined; // 不许引用自己或未来
    return results.get(n);
  };

  const out: any = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    // 数组字段（materialIds）：整体替换成 id 数组
    if (Array.isArray(value)) {
      const first = value[0];
      if (value.length === 1 && typeof first === "string" && first.startsWith("$step")) {
        const data = refOf(first);
        const ids = data === undefined ? [] : idsOf(data);
        out[key] = ids.length > 0 ? ids : value;
      } else {
        out[key] = value;
      }
      continue;
    }
    // 字符串字段（courseId / taskId / materialId）
    if (typeof value === "string" && value.startsWith("$step")) {
      const data = refOf(value);
      out[key] = oneId(data, key) ?? value;
      continue;
    }
    out[key] = value;
  }
  return out;
}

async function executeRun(runId: string): Promise<ExecResult | null> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;

  await db.update(runs).set({ status: "RUNNING" }).where(eq(runs.id, runId));

  const rows = await db.select().from(steps).where(eq(steps.runId, runId)).orderBy(asc(steps.idx));
  let doneCount = 0;
  let failMsg: string | null = null;
  let awaiting: ExecResult["awaiting"] = null;
  // 按「步骤在计划里的位置」缓存结果（从 0 开始），$stepN 的 N 就是它。
  // 注意不能用数据库的 idx：那边是从 1 开始的。
  const results = new Map<number, unknown>();
  // ★ 恢复已完成步骤的结果：确认/跳过之后再次进入 executeRun 时，
  //   前面 DONE 的步骤不会再执行，但后面的 $stepN 还要引用它们的结果。
  rows.forEach((st, i) => {
    if (st.status === "DONE" && st.result) {
      try {
        results.set(i, JSON.parse(st.result));
      } catch {
        /* 坏结果忽略，后续引用会原样保留并报错 */
      }
    }
  });
  let pos = 0;

  for (const st of rows) {
    const selfPos = pos++; // 这一步在计划里的位置（0 起），$stepN 的 N 就是它

    // 每步之间检查是否被中止（abort 可能在两步之间发生）
    const [curRun] = await db.select().from(runs).where(eq(runs.id, runId));
    if (curRun?.status === "ABORTED") {
      awaiting = null;
      break;
    }

    const runnable = st.status === "PENDING" || st.status === "CONFIRMED";
    if (!runnable) continue;

    const def = ToolDefs[st.tool as ToolName];

    // ★ 关键：需人工确认的步骤，第一次遇到时挂起，等 /steps/:stepId/confirm
    if (def?.requiresConfirm && st.status === "PENDING") {
      await db.update(steps).set({ status: "AWAITING_CONFIRM" }).where(eq(steps.id, st.id));
      awaiting = {
        stepId: st.id,
        idx: st.idx,
        tool: st.tool,
        args: resolveStepArgs(JSON.parse(st.args), results, selfPos),
        reason: st.reason ?? "",
      };
      break;
    }

    await db
      .update(steps)
      .set({ status: "RUNNING", startedAt: new Date().toISOString() })
      .where(eq(steps.id, st.id));

    try {
      const realArgs = resolveStepArgs(JSON.parse(st.args), results, selfPos);
      const out = await runTool(st.tool as ToolName, realArgs);
      results.set(selfPos, out.data); // 供后面的步骤用 "$stepN" 引用
      await db
        .update(steps)
        .set({
          status: "DONE",
          result: JSON.stringify(out.data),
          finishedAt: new Date().toISOString(),
        })
        .where(eq(steps.id, st.id));
      doneCount++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db
        .update(steps)
        .set({ status: "FAILED", error: msg.slice(0, 300), finishedAt: new Date().toISOString() })
        .where(eq(steps.id, st.id));
      failMsg = `第 ${st.idx} 步失败：${msg}`;
      break;
    }
  }

  // 四种结局：被中止 → ABORTED；有失败 → PARTIAL；有挂起 → AWAITING_CONFIRM；否则 DONE
  const [lastRun] = await db.select().from(runs).where(eq(runs.id, runId));
  const aborted = lastRun?.status === "ABORTED";
  const finalStatus = aborted ? "ABORTED" : failMsg ? "PARTIAL" : awaiting ? "AWAITING_CONFIRM" : "DONE";

  await db
    .update(runs)
    .set({
      status: finalStatus,
      finishedAt:
        finalStatus === "PARTIAL" || finalStatus === "DONE" || finalStatus === "ABORTED"
          ? new Date().toISOString()
          : null,
    })
    .where(eq(runs.id, runId));

  const fresh = await db.select().from(steps).where(eq(steps.runId, runId)).orderBy(asc(steps.idx));

  return {
    runId,
    status: finalStatus,
    done: doneCount,
    failed: failMsg ? 1 : 0,
    error: failMsg,
    awaiting,
    steps: fresh.map((s) => ({
      stepId: s.id,
      idx: s.idx,
      tool: s.tool,
      status: s.status,
      result: s.result ? JSON.parse(s.result) : null,
      error: s.error,
    })),
  };
}

// ===== 执行计划 =====
app.post("/api/runs/:id/execute", async (req, res) => {
  const runId = req.params.id;
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  if (run.status !== "AWAITING_CONFIRM" && run.status !== "RUNNING") {
    return fail(res, 409, "CONFLICT", "这个计划现在不能执行", "刷新页面看看最新状态");
  }

  const result = await executeRun(runId);
  if (!result) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  res.json({ ok: true, data: result });
});

// ===== 确认某个挂起的步骤，确认后继续执行 =====
app.post("/api/runs/:id/steps/:stepId/confirm", async (req, res) => {
  const { id: runId, stepId } = req.params;
  const [st] = await db.select().from(steps).where(eq(steps.id, stepId));
  if (!st || st.runId !== runId) return fail(res, 404, "NOT_FOUND", "步骤不存在", "");
  if (st.status !== "AWAITING_CONFIRM") {
    return fail(res, 409, "CONFLICT", "这一步现在不用确认", "可能已经处理过了，刷新看看最新进度");
  }

  await db.update(steps).set({ status: "CONFIRMED" }).where(eq(steps.id, stepId));

  const result = await executeRun(runId);
  if (!result) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  res.json({ ok: true, data: result });
});

// ===== 跳过一个挂起的步骤，继续执行后面的 =====
app.post("/api/runs/:id/steps/:stepId/skip", async (req, res) => {
  const { id: runId, stepId } = req.params;
  const [st] = await db.select().from(steps).where(eq(steps.id, stepId));
  if (!st || st.runId !== runId) return fail(res, 404, "NOT_FOUND", "步骤不存在", "");
  if (st.status !== "AWAITING_CONFIRM") {
    return fail(res, 409, "CONFLICT", "这一步现在不能跳过", "可能已经处理过了，刷新看看最新进度");
  }

  await db
    .update(steps)
    .set({ status: "SKIPPED", finishedAt: new Date().toISOString() })
    .where(eq(steps.id, stepId));

  const result = await executeRun(runId);
  if (!result) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  res.json({ ok: true, data: result });
});

// ===== 整体撤销：逆序还原所有已完成的步骤 =====
app.post("/api/runs/:id/undo", async (req, res) => {
  const runId = req.params.id;
  const done = await db
    .select()
    .from(steps)
    .where(eq(steps.runId, runId))
    .orderBy(desc(steps.idx));

  const finished = done.filter((s) => s.status === "DONE");
  if (finished.length === 0) {
    return fail(res, 409, "CONFLICT", "这个计划没有已完成的步骤", "先执行再撤销");
  }

  const reverted: number[] = [];
  const failed: { idx: number; reason: string }[] = [];

  for (const st of finished) {
    const def = ToolDefs[st.tool as ToolName];
    // 只读步骤没有副作用，不需要回滚，也不能算"撤销失败"
    if (def?.readonly) continue;

    const result = st.result ? JSON.parse(st.result) : null;
    const opId = result?.opId;
    if (!opId) {
      failed.push({ idx: st.idx, reason: "该步骤没有操作记录，无法撤销" });
      continue;
    }
    try {
      await revert(opId);
      reverted.push(st.idx);
      await db
        .update(steps)
        .set({ status: "REVERTED", finishedAt: new Date().toISOString() })
        .where(eq(steps.id, st.id));
    } catch (e) {
      failed.push({ idx: st.idx, reason: e instanceof Error ? e.message : String(e) });
    }
  }

  await db
    .update(runs)
    .set({
      status: failed.length === 0 ? "REVERTED" : "PARTIAL",
      finishedAt: new Date().toISOString(),
    })
    .where(eq(runs.id, runId));

  res.json({
    ok: true,
    data: {
      runId,
      revertedCount: reverted.length,
      revertedSteps: reverted,
      failed,
      allReverted: failed.length === 0,
    },
  });
});

// ===== 中止执行 =====
app.post("/api/runs/:id/abort", async (req, res) => {
  const runId = req.params.id;
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  if (["DONE", "PARTIAL", "REVERTED", "ABORTED"].includes(run.status)) {
    return fail(res, 409, "CONFLICT", "这个计划已经结束，不用再中止");
  }

  // 等待确认的步骤重置为待执行，避免「整轮已中止却还有步骤等确认」的矛盾状态
  await db
    .update(steps)
    .set({ status: "PENDING" })
    .where(and(eq(steps.runId, runId), eq(steps.status, "AWAITING_CONFIRM")));

  await db
    .update(runs)
    .set({ status: "ABORTED", finishedAt: new Date().toISOString() })
    .where(eq(runs.id, runId));

  res.json({ ok: true, data: { runId, status: "ABORTED" } });
});

// ===== 计划列表 =====
app.get("/api/runs", async (_req, res) => {
  const rows = await db.select().from(runs).orderBy(desc(runs.createdAt));
  res.json({
    ok: true,
    data: rows.map((r) => ({ ...r, plan: JSON.parse(r.plan) })),
  });
});

// ===== 计划详情 =====
app.get("/api/runs/:id", async (req, res) => {
  const [run] = await db.select().from(runs).where(eq(runs.id, req.params.id));
  if (!run) return fail(res, 404, "NOT_FOUND", "计划不存在", "");
  const rows = await db.select().from(steps).where(eq(steps.runId, req.params.id)).orderBy(asc(steps.idx));
  res.json({
    ok: true,
    data: {
      ...run,
      plan: JSON.parse(run.plan),
      steps: rows.map((r) => ({
        ...r,
        args: JSON.parse(r.args),
        result: r.result ? JSON.parse(r.result) : null,
      })),
    },
  });
});

// ===== 手动删除作业（走 runTool，留快照可撤销）=====
app.delete("/api/tasks/:id", async (req, res) => {
  try {
    res.json(await runTool("delete_task", { taskId: req.params.id }));
  } catch (e) {
    const err = e as ToolError;
    const status = err.code === "NOT_FOUND" ? 404 : 409;
    fail(res, status, err.code, err.message, err.hint);
  }
});

app.patch("/api/tasks/:id", async (req, res) => {
  const parsed = PatchTaskInput.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, "INVALID_PARAM", "填写的内容不合法", "检查课程、标题、截止时间、优先级是否填写正确");
  }
  await db.update(tasks).set(parsed.data).where(eq(tasks.id, req.params.id));
  const [row] = await db.select().from(tasks).where(eq(tasks.id, req.params.id));
  if (!row) return fail(res, 404, "NOT_FOUND", "作业不存在", "");
  res.json({ ok: true, data: row });
});

app.use((_req, res) => {
  fail(res, 404, "NOT_FOUND", "接口不存在");
});

// ===== 兜底错误处理 =====
// express.json() 遇到非法 JSON 会抛 SyntaxError，默认返回 HTML 堆栈页（还带服务器路径）；
// 这里统一转成项目约定的 { ok:false, error:{ code, message, hint } }
app.use((err: any, _req: any, res: any, _next: any) => {
  if (err?.type === "entity.parse.failed" || err instanceof SyntaxError) {
    return fail(res, 400, "INVALID_PARAM", "请求体不是合法 JSON", String(err.message ?? "").slice(0, 120));
  }
  fail(res, 500, "INTERNAL", "服务器内部错误", String(err?.message ?? err).slice(0, 200));
});

await ensureSchema();
const seeded = await seedIfEmpty();
if (seeded) console.log("  已写入演示数据（2 门课 + 3 个作业）");

const port = Number(process.env.PORT ?? 8787);
app.listen(port, "127.0.0.1", () => {
  console.log("");
  console.log("  ✅ 后端已启动");
  console.log(`     网页:http://127.0.0.1:${port}`);
  console.log(`     作业:http://127.0.0.1:${port}/api/tasks`);
  console.log(`     计划:http://127.0.0.1:${port}/api/runs`);
  console.log("");
});
