import dotenv from "dotenv";
dotenv.config({ path: ["./.env", "../../.env"] });

import OpenAI from "openai";
import { z } from "zod";
import { ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { asc } from "drizzle-orm";
import { courses, materials, materialChunks } from "./db/schema";
import { runTool } from "./tools";

const MODEL = process.env.LLM_MODEL ?? "deepseek-chat";

function getLlm() {
  return new OpenAI({
    apiKey: process.env.LLM_API_KEY ?? "",
    baseURL: process.env.LLM_BASE_URL,
  });
}

const tools = (Object.keys(ToolDefs) as ToolName[]).map((name) => {
  const d = ToolDefs[name];
  return {
    type: "function" as const,
    function: {
      name,
      description:
        d.describe({}) +
        (d.readonly ? "（只读）" : "") +
        (d.requiresConfirm ? "（需用户确认）" : ""),
      parameters: z.toJSONSchema(d.args) as Record<string, unknown>,
    },
  };
});

/* ===================== 模式一：单步执行（历史保留） ===================== */

export async function askAgent(text: string) {
  const cs = await db.select().from(courses);
  const courseLine = cs.map((c) => `${c.name}(id=${c.id})`).join(";");

  const llm = getLlm();
  const res = await llm.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          `今天是 ${new Date().toISOString()}。你是「课栈」的助手，只能调用给定工具。\n` +
          "规则：\n" +
          "1. 不要反复追问。能合理推断的就推断，并在 reply 里说明你的假设。\n" +
          "2. “这周五”“明天”“下周一”等相对时间，先按今天的日期换算成 YYYY-MM-DDTHH:mm:00 再填。\n" +
          "3. 用户说的课程不在列表里时，选最接近的一门并在 reply 里说明；确实没有就追问。\n" +
          "4. 新建作业的 courseId 必须是下面列表里真实存在的。\n" +
          `当前课程：${courseLine || "（暂无）"}。`,
      },
      { role: "user", content: text },
    ],
    tools,
    tool_choice: "auto",
  });

  const msg = res.choices[0]?.message;
  const steps: any[] = [];

  for (const call of msg?.tool_calls ?? []) {
    if (call.type !== "function") continue;
    const name = call.function.name as ToolName;
    let args: unknown = {};
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch {
      args = {};
    }
    try {
      const out = await runTool(name, args);
      steps.push({ tool: name, args, ok: true, result: out.data });
    } catch (e) {
      steps.push({ tool: name, args, ok: false, error: (e as Error).message });
    }
  }

  return { reply: msg?.content ?? "", steps, usage: res.usage ?? null };
}

/* ===================== 模式二：多步计划（只出计划，不执行） ===================== */

const PlanSchema = z
  .object({
    intent: z.enum(["archive", "schedule", "report", "manage", "ask", "unknown"]),
    clarify: z.array(z.string()).max(5).default([]),
    steps: z
      .array(
        z.object({
          tool: z.string(),
          args: z.record(z.string(), z.unknown()),
          reason: z.string().max(80),
        }),
      )
      .max(12)
      .default([]),
  })
  // 三条互斥规则：挡住「自相矛盾」的计划（字段都合法，组合起来是废数据）
  .refine((p) => p.clarify.length === 0 || p.intent === "unknown", {
    message: "clarify 非空时 intent 必须是 unknown",
    path: ["intent"],
  })
  .refine((p) => p.intent !== "unknown" || p.steps.length === 0, {
    message: "intent 为 unknown 时 steps 必须为空",
    path: ["steps"],
  })
  .refine((p) => p.intent === "unknown" || p.steps.length > 0, {
    message: "intent 不是 unknown 时 steps 不能为空",
    path: ["steps"],
  })
  // manage 必须有实际动作，不能只列一遍作业就交差（模型有时会漏掉写步骤）
  .refine(
    (p) =>
      p.intent !== "manage" ||
      p.steps.some(
        (s) =>
          s.tool === "set_task_status" ||
          s.tool === "delete_task" ||
          s.tool === "update_task" ||
          s.tool === "add_course" ||
          s.tool === "rename_course" ||
          s.tool === "delete_course",
      ),
    {
      message:
        "intent 为 manage 时 steps 必须包含 set_task_status / delete_task / update_task / add_course / rename_course / delete_course",
      path: ["steps"],
    },
  );

export type PlanResult = z.infer<typeof PlanSchema> & { usage: unknown; attempts: number };

export async function makePlan(text: string): Promise<PlanResult> {
  const cs = await db.select().from(courses);
  const courseLine = cs.map((c) => `${c.name}(id=${c.id})`).join("；");

  const toolList = (Object.keys(ToolDefs) as ToolName[])
    .map((n) => {
      const def = (ToolDefs as Record<string, { args: z.ZodTypeAny; describe: (a: unknown) => string }>)[n];
      const js = z.toJSONSchema(def.args) as { properties?: Record<string, unknown> };
      const props = js?.properties ? Object.keys(js.properties).join("、") : "";
      return `${n}(${props})`;
    })
    .join("；");

  const system =
    "你是「课栈」的任务规划器。把用户的一句话拆成可执行的步骤，只输出 JSON，不要任何解释文字。\n" +
    `今天是 ${new Date().toISOString()}。相对时间（这周五、明天、下周一）先换算成 ISO 格式再填，例如 2026-12-12T23:59:00+08:00。\n` +
    `可用课程：${courseLine || "（暂无）"}\n` +
    "\n" +
    '输出格式：{"intent":"schedule","clarify":[],"steps":[{"tool":"工具名","args":{},"reason":"这一步为什么"}]}\n' +
    "\n" +
    "规则：\n" +
    "1. 一步只做一件事，不要重复；总步数不超过 8 步。\n" +
    "2. tool 必须是下面列出的工具之一，名字要精确，不许自创。\n" +
    "3. 每个 step 的 args 必须符合该工具的参数要求，不要多写字段；没有的参数就不要写。\n" +
    "4. 先定 intent：archive（整理归类 / 资料改名移动删除）/ schedule（排期）/ report（生成或查询汇总）/ manage（新增/改名/删除课程，修改或删除已有作业）/ unknown。只要能归入前四类，就不许填 unknown。\n" +
    "   但如果用户要做的事没有任何工具能做（超出工具能力，例如「把资料导出成 PDF」），也填 unknown，并在 clarify 里说明原因和能替代做到的部分。\n" +
    "5. 只有动作和对象都不明确时才填 unknown（例如「弄一下」「随便弄弄」「处理一下你看着办」）；此时 steps 必须是空数组 []，clarify 里列 1-3 个要问的问题。\n" +
    "   「课件文件名太乱了统一一下」「资料太乱整理一下」里的「统一 / 整理 / 归类」都算动作明确，intent 是 archive，不要填 unknown。\n" +
    "   「把资料弄一下」「帮我处理一下」这类只有泛泛动词、没说清要做什么的，算动作不明确，intent 填 unknown，不要猜成 archive。\n" +
    "   「考试安排排一下」「这周的作业排进日程」这类虽然没说细节，但「排期 / 安排」这个动作是明确的，intent 填 schedule，缺什么用 search_materials 去查，不要填 unknown。\n" +
    "   只是问「有什么考试」「有没有作业」「还有哪些没做完」这类查询，intent 填 report，不要填 schedule。\n" +
    "6. 缺「哪门课 / 哪份资料」这类参数时，不要问用户，先安排一步 search_materials 查询，再继续。\n" +
    "7. 涉及具体资料的任务（archive/schedule/report），第一步一律用 search_materials；课程 id 已在上面的「可用课程」里给出，不要先调 list_courses（只有用户明确要求查看课程列表时才用 list_courses）。\n" +
    "8. intent 为 schedule 时，steps 中必须至少包含 1 个 create_task / create_schedule_slot / update_schedule_slot / delete_schedule_slot。\n" +
    "9. report 类任务必须先 search_materials，再 generate_report；\n" +
    "   但如果用户只是查询已有作业（例如「还有哪些没做完」「列出所有待办」），第一步用 list_tasks 即可，不必 generate_report，intent 填 report。\n" +
    "   如果是查询日程安排（例如「这周有什么安排」「我周六有课吗」），intent 填 report，第一步用 list_schedule_slots（可带 from / to 两个 ISO 时间）。\n" +
    "   查询历史报告用 list_reports；删除报告用 delete_report（先 list_reports 拿 reportId，再用 \"$step0\" 引用），intent 填 report。\n" +
    "10. 不得编造 id。课程 id 只能用上面「可用课程」里给出的；资料 id、任务 id 你在规划时不知道，\n" +
    '    要写成 "$stepN" 引用第 N 步的结果（从 0 开始），并在它之前安排产出该 id 的步骤。\n' +
    '    例：第 0 步 search_materials，第 1 步 extract_todos 的 materialIds 写 ["$step0"]；\n' +
    '    第 0 步 list_tasks，第 1 步 delete_task 的 taskId 写 "$step0"。\n' +
    '    绝对不要写中文占位符（如「待确认」），那会让执行直接失败。\n' +
    `11. 可用工具及参数：${toolList}\n` +
    "12. create_task 只接受 courseId、title、dueAt、priority、materialId 这几个字段；\n" +
    "    title 必须是直接写出来的中文标题（例如「树与二叉树实验报告」），不要写 $stepN，也不要写 todos 之类的其他字段。\n" +
    "    priority 必须是数字 1、2、3（1 最高），不要写成字符串或「高 / 中 / 低」。\n" +
    "    从资料里提取作业时，按 extract_todos 的结果人工概括几个作业标题，每个作业单独一步 create_task。\n" +
    "13. 不要把 extract_todos 的返回值整包塞进 create_task；extract_todos 只读、不落库。\n" +
    "14. 对「已经存在的某条作业」改状态、删除、或排期（例如「把之前的二叉树实验标为完成」「删掉那条过期的作业」「给已建好的计网实验排时间」），\n" +
    '    第一步一律用 list_tasks（可用 q 按标题过滤、courseId 限定课程），后续步骤的 taskId 写 "$step0"。\n' +
    "    q 用短关键词（如「二叉树」「计网实验」），不要整句照抄用户的话。\n" +
    "    这类用户意图的 intent 填 manage；只有「给已有作业排时间」仍填 schedule（但不需 create_task）。\n" +
    "15. delete_task 只在用户明确说「删除 / 删掉 / 移除 / 不要了」某条作业时使用；\n" +
    "    用户确认由执行阶段的服务端闸门自动完成，规划阶段照常把 delete_task 写进 steps，不要因为需要确认就省略；\n" +
    "    用户只是说「做完 / 已完成 / 标记完成」时用 set_task_status，不要用 delete_task；\n" +
    "    用户说「推迟 / 延期 / 改截止时间 / 改标题 / 改优先级」时用 update_task（它支持改 dueAt、title、priority），不要用 delete_task；\n" +
    "    不确定用户指哪条作业时，先用 list_tasks 查，不要凭空猜 taskId。\n" +
    "16. 用户说的是「资料 / 课件 / 文件 / 资料名」时，只用资料相关工具（search_materials / read_material_text / move_material / rename_material / delete_material / extract_todos），\n" +
    "    不要用作业工具（list_tasks / update_task / set_task_status / delete_task）；用户没提到作业时不要查 list_tasks。\n" +
    "    资料改名用 rename_material（title 写新名字），删除资料用 delete_material（会先请用户确认），不要用 update_task / delete_task。\n" +
    "    用户要新增课程时用 add_course（name 写课程名，intent 填 manage）；课程改名用 rename_course、删除课程用 delete_course（删除会先请用户确认，且课程下不能还有资料或作业），intent 都填 manage。\n" +
    "    例：「英语作文模板应该是高数的期末复习资料，名字起错了」→ intent 填 archive：search_materials → rename_material / move_material（归到高等数学）。\n" +
    '    例：「把「英语作文模板」这份资料删掉」→ intent 填 archive：search_materials → delete_material（materialId 写 "$step0"）。\n' +
    "17. 用户要做的事没有对应工具时，不要硬凑别的工具来「假装做到」（例如不能用 update_task 去改课程名，也不能用 move_material 冒充删除资料）。\n" +
    "    intent 填 unknown，steps 必须是空数组 []，在 clarify 里直说：「目前没有 xxx 的工具，做不了」，并说明能替代做到的部分。\n" +
    "    例：「给这门课加一个备注说明」→ 没有对应工具 → intent 填 unknown，steps []，clarify 说明做不了。\n" +
    "    例：「把这份资料导出成 PDF 发到邮箱」→ 没有导出/发送类工具 → intent 填 unknown，clarify 说明做不了。\n" +
    "18. 改日程 / 取消日程用 update_schedule_slot / delete_schedule_slot（需要 slotId，通常先 list_schedule_slots 拿，再用 \"$step0\" 引用），intent 填 schedule；\n" +
    "    查看历史报告用 list_reports，删除报告用 delete_report（先 list_reports 拿 reportId 再引用），intent 填 report。";

  const userMsg = { role: "user" as const, content: text };
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: system },
    userMsg,
  ];

  const llm = getLlm();
  let lastErr = "";
  // 把每次模型调用的 token 用量累加起来（重试也计入），返回给界面展示
  let usageAcc: Record<string, number> | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await llm.chat.completions.create({
      model: MODEL,
      response_format: { type: "json_object" },
      messages,
    });

    if (res.usage) {
      usageAcc = usageAcc || {};
      for (const [k, v] of Object.entries(res.usage as unknown as Record<string, unknown>)) {
        if (typeof v === "number") usageAcc[k] = (usageAcc[k] || 0) + v;
      }
    }

    const raw = res.choices[0]?.message?.content ?? "{}";

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      lastErr = "模型没有返回合法 JSON";
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `上次输出不是合法 JSON（${lastErr}）。请只输出修正后的完整 JSON。` });
      continue;
    }

    const parsed = PlanSchema.safeParse(parsedJson);
    if (!parsed.success) {
      lastErr =
        "计划格式不合法：" +
        parsed.error.issues
          .map((i: { path: PropertyKey[]; message: string }) => `${i.path.join(".")}: ${i.message}`)
          .join("; ");
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `上次输出不合格：${lastErr}。请只输出修正后的完整 JSON。` });
      continue;
    }

    // 逐个校验：工具必须存在，参数必须符合该工具的定义
    let stepErr: string | null = null;
    for (const s of parsed.data.steps) {
      const def = (ToolDefs as Record<string, { args: z.ZodTypeAny }>)[s.tool];
      if (!def) {
        stepErr = `模型编造了不存在的工具：${s.tool}`;
        break;
      }
      const check = def.args.safeParse(s.args);
      if (!check.success) {
        stepErr =
          `工具 ${s.tool} 参数不合法：` +
          check.error.issues
            .map((i: { path: PropertyKey[]; message: string }) => `${i.path.join(".")}: ${i.message}`)
            .join("; ") +
          `（args=${JSON.stringify(s.args)}）`;
        break;
      }
    }

    if (stepErr) {
      lastErr = stepErr;
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: `上次输出不合格：${stepErr}。请只输出修正后的完整 JSON，并严格遵守可用工具及参数列表。`,
      });
      continue;
    }

    return { ...parsed.data, usage: usageAcc, attempts: attempt + 1 };
  }

  throw new Error(lastErr || "模型多次返回不合格计划");
}
/* ===================== 资料内问答（乙的分块 + 定位标签，带引用） ===================== */

function bigrams(text: string): string[] {
  const out: string[] = [];
  for (const seg of text.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/).filter(Boolean)) {
    if (/^[\u4e00-\u9fa5]+$/.test(seg)) {
      if (seg.length === 1) out.push(seg);
      for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
    } else {
      out.push(seg.toLowerCase());
    }
  }
  return Array.from(new Set(out));
}

export async function askMaterial(question: string, materialId?: string) {
  const q = question.trim();
  const tokens = bigrams(q);
  const allMats = await db.select().from(materials);
  const matById = new Map(allMats.map((m) => [m.id, m]));
  let chunks = await db.select().from(materialChunks).orderBy(asc(materialChunks.seq));
  if (materialId) chunks = chunks.filter((c) => c.materialId === materialId);

  const scored = chunks
    .map((c) => {
      const mat = matById.get(c.materialId);
      const hay = `${mat?.title ?? ""} ${c.text}`;
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score++;
      return { c, mat, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  if (scored.length === 0) {
    return { question: q, refused: true, answer: "资料里没有找到相关内容。", citations: [], hits: [], usage: null };
  }

  const passages = scored
    .map(({ c, mat }) => `[${mat?.title ?? ""} ${c.label}]\n${c.text}`)
    .join("\n\n");

  const llm = getLlm();
  const res = await llm.chat.completions.create({
    model: MODEL,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content:
          "你是「课栈」的资料助手。只依据给定的资料片段回答，不要编造。\n" +
          "回答中的引用必须原样使用给出的方括号标签，例如 [第3章 树与二叉树.docx 第4段]。\n" +
          "每个结论后面标注引用；资料里没有的信息，回答「资料里没有找到相关内容。」",
      },
      { role: "user", content: `资料片段：\n${passages}\n\n问题：${q}` },
    ],
  });
  const answer = res.choices[0]?.message?.content?.trim() ?? "";

  // 只认“这次给它的片段”里的标签，编出来的引用直接丢掉
  const citations: { label: string; title: string; excerpt: string }[] = [];
  const seen = new Set<string>();
  for (const { c, mat } of scored) {
    const label = `${mat?.title ?? ""} ${c.label}`;
    if (answer.includes(`[${label}]`) && !seen.has(label)) {
      seen.add(label);
      citations.push({ label, title: mat?.title ?? "", excerpt: c.text.slice(0, 120) });
    }
  }
  if (citations.length === 0) {
    return {
      question: q,
      refused: true,
      answer: "资料里没有找到相关内容。",
      citations: [],
      hits: scored.slice(0, 3).map(({ c, mat, score }) => ({
        title: mat?.title ?? "",
        label: c.label,
        score,
        excerpt: c.text.slice(0, 120),
      })),
    };
  }
  return { question: q, refused: false, answer, citations, usage: res.usage ?? null };
}