/**
 * 解析模型返回。
 *
 * 开了 JSON Output 也照样可能拿到 ```json 包着的、或者前后带一句解释的，
 * 所以这里不假设"一定是纯 JSON"：截取第一个 { 到最后一个 }，再 parse。
 */
export interface ModelAnswer {
  answer: string;
  citations: string[];
}

export function parseModelAnswer(content: string): ModelAnswer {
  const text = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回 JSON 对象");

  let obj: any;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    throw new Error(`JSON 解析失败：${e instanceof Error ? e.message : String(e)}`);
  }

  const answer = typeof obj?.answer === "string" ? obj.answer.trim() : "";
  if (!answer) throw new Error("JSON 里没有 answer 字符串");

  const citations = Array.isArray(obj?.citations)
    ? obj.citations.filter((x: unknown): x is string => typeof x === "string")
    : [];
  return { answer, citations };
}