import dotenv from "dotenv";
dotenv.config({ path: "../../.env" });

import OpenAI from "openai";
import { z } from "zod";
import { ToolDefs, type ToolName } from "@xueqi/shared";
import { db } from "./db/client";
import { courses } from "./db/schema";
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

export async function askAgent(text: string) {
  const cs = await db.select().from(courses);
  const courseLine = cs.map((c) => `${c.name}(id=${c.id})`).join("；");

  const llm = getLlm();
  const res = await llm.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          "你是「有谱」的助手。只能调用提供的工具，不要编造工具名。" +
          "用户没提到的参数不要猜。" +
          `当前课程：${courseLine || "（暂无）"}。新建作业必须用上面真实存在的 id。`,
      },
      { role: "user", content: text },
    ],
    tools,
    tool_choice: "auto",
  });

  const msg = res.choices[0]?.message;
  const steps: any[] = [];

  for (const call of msg?.tool_calls ?? []) {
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