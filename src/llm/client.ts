/**
 * 大模型客户端。不装 SDK，直接用 fetch。
 *
 * 为什么不用 openai 包：DeepSeek / 智谱 / 硅基流动都兼容 OpenAI 的
 * `POST {base}/chat/completions`，一个 fetch 就能打三家；装 SDK 反而多一层版本坑。
 *
 * 配置全走环境变量（见 .env.example），换模型只改 .env，不改代码。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  jsonMode: boolean;
  /** 1 = 不联网，用本地假模型（没申请到 key 也能先跑通链路） */
  fake: boolean;
}

export type LlmErrorCode =
  | "NO_API_KEY"
  | "NETWORK"
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "HTTP_4XX"
  | "HTTP_5XX"
  | "BAD_RESPONSE";

export class LlmError extends Error {
  constructor(public code: LlmErrorCode, message: string) {
    super(message);
    this.name = "LlmError";
  }
}

export interface ChatResult {
  content: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  ms: number;
}

export function loadConfig(): LlmConfig {
  try {
    // Node 21+ 自带读 .env，不用 dotenv。没有 .env 就静默跳过。
    process.loadEnvFile?.(path.join(ROOT, ".env"));
  } catch {
    /* 没有 .env 不影响：下面的默认值 + 环境变量照样能跑 */
  }
  return {
    baseUrl: (process.env.LLM_BASE_URL ?? "https://api.deepseek.com/v1").replace(/\/+$/, ""),
    model: process.env.LLM_MODEL ?? "deepseek-chat",
    apiKey: process.env.LLM_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? "",
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30_000),
    jsonMode: process.env.LLM_JSON_MODE !== "0",
    fake: process.env.LLM_FAKE === "1",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function retriable(e: unknown): boolean {
  return (
    e instanceof LlmError &&
    (e.code === "NETWORK" || e.code === "TIMEOUT" || e.code === "RATE_LIMIT" || e.code === "HTTP_5XX")
  );
}

async function callOnce(messages: ChatMessage[], cfg: LlmConfig): Promise<ChatResult> {
  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: 0.2,          // 要它照着片段说，不需要创造力
        max_tokens: 800,           // 答案就三五句话，给太多会开始编
        stream: false,
        ...(cfg.jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new LlmError("TIMEOUT", `模型 ${cfg.timeoutMs}ms 没返回（网络慢，或 max_tokens 太大）`);
    }
    throw new LlmError("NETWORK", `连不上模型服务：${msg}`);
  }

  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    if (res.status === 429) throw new LlmError("RATE_LIMIT", `被限流了（429）：${body}`);
    if (res.status >= 500) throw new LlmError("HTTP_5XX", `模型服务 ${res.status}：${body}`);
    throw new LlmError("HTTP_4XX", `请求被拒（${res.status}）：${body}。先看 key、model 名、baseUrl`);
  }

  const data = (await res.json()) as any;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new LlmError("BAD_RESPONSE", `返回里没有 choices[0].message.content：${JSON.stringify(data).slice(0, 200)}`);
  }
  return {
    content,
    model: String(data?.model ?? cfg.model),
    promptTokens: data?.usage?.prompt_tokens,
    completionTokens: data?.usage?.completion_tokens,
    ms: Date.now() - t0,
  };
}

/** 失败自动重试 1 次（只重试"可能是抖动"的错：网络/超时/限流/5xx） */
export async function chatJson(
  messages: ChatMessage[],
  cfg: LlmConfig,
  opts: { retries?: number } = {},
): Promise<ChatResult> {
  if (!cfg.apiKey) {
    throw new LlmError("NO_API_KEY", "没有 LLM_API_KEY：在 .env 里写 LLM_API_KEY=sk-...，或临时设 LLM_FAKE=1");
  }
  const retries = opts.retries ?? 1;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await callOnce(messages, cfg);
    } catch (e) {
      last = e;
      if (!retriable(e) || attempt === retries) break;
      console.warn(`  模型调用失败（${(e as LlmError).code}），${800 * (attempt + 1)}ms 后重试…`);
      await sleep(800 * (attempt + 1));
    }
  }
  throw last instanceof Error ? last : new LlmError("NETWORK", String(last));
}