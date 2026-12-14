/**
 * 拼 prompt。
 *
 * 三条硬规则：
 *   1. 只依据片段回答，不许用模型自己的知识
 *   2. 每条结论后面必须带 [第N页] / [第N张] / [第N段] / [第N行]
 *   3. 片段里没有就直说"资料里没有找到"，不许猜
 *
 * 片段标签直接用 locatorLabel() 渲染好的中文，模型只要照抄，
 * 不要求它自己把 kind 翻译成"页/段/行"——少一步推理，少一类错。
 */
import type { ChatMessage } from "../llm/client.js";
import type { SearchHit } from "../search/search.js";

export const SYSTEM_PROMPT = `你是课程资料问答助手。你只能依据【资料片段】回答，禁止使用片段以外的知识，禁止猜测。

规则：
1. answer 里每一条结论后面必须标出来源，格式严格为 [第N页]、[第N张]、[第N段]、[第N行]；
   N 必须等于片段标签里的数字，不许自己算页码，也不许把"段"写成"页"。
2. 片段里没有答案时，answer 只写"资料里没有找到相关内容"，citations 输出空数组，不要编。
3. 只输出一个 JSON 对象，不要 markdown 代码块，不要解释：
{"answer": "……[第3页]", "citations": ["第3页"]}`;

export function buildMessages(question: string, hits: SearchHit[]): ChatMessage[] {
  const blocks = hits
    .map((h, i) => `[片段${i + 1}] 《${h.name}》 ${h.label}\n${h.text}`)
    .join("\n\n");
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `问题：${question}\n\n【资料片段】\n${blocks}`,
    },
  ];
}

/** 验收要求"把 prompt 打印出来自己读一遍"，就用它 */
export function renderPrompt(messages: ChatMessage[]): string {
  return messages.map((m) => `### ${m.role}\n${m.content}`).join("\n\n");
}