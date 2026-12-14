/**
 * 检索接口。用 Node 自带的 node:http，不装 Express：一个路由，装了只是多一个依赖。
 * 启动：pnpm server  （默认 http://127.0.0.1:8787）
 */
import http from "node:http";
import { openDb } from "../db/db.js";
import { searchChunks } from "../search/search.js";
import { ask } from "../qa/ask.js";

const PORT = Number(process.env.PORT ?? 8787);
const db = openDb();

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Access-Control-Allow-Origin": "*",           // 丙的前端在别的端口，跨域必须放开
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  });
  res.end(text);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 64 * 1024) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      const chunks = Number((db.prepare("SELECT count(*) AS n FROM chunks").get() as any)?.n ?? 0);
      const terms = Number((db.prepare("SELECT count(*) AS n FROM chunk_terms").get() as any)?.n ?? 0);
      sendJson(res, 200, { ok: true, chunks, terms });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/materials/search") {
      const q = (url.searchParams.get("q") ?? "").trim();
      const limit = Number(url.searchParams.get("limit") ?? 5);
      const t0 = performance.now();
      const hits = searchChunks(db, q, { limit });
      sendJson(res, 200, { query: q, tookMs: Number((performance.now() - t0).toFixed(1)), hits });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/ask") {
      const raw = await readBody(req).catch(() => null);
      if (raw === null) {
        return void sendJson(res, 413, { error: "BODY_TOO_LARGE", message: "请求体超过 64KB" });
      }
      let body: any;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return void sendJson(res, 400, { error: "INVALID_JSON", message: "body 不是合法 JSON" });
      }
      const question = String(body?.question ?? "").trim();
      if (!question) {
        return void sendJson(res, 400, { error: "INVALID_PARAM", message: "question 不能为空" });
      }
      const materialId = body?.materialId ? Number(body.materialId) : undefined;
      sendJson(res, 200, await ask(db, question, { materialId }));
      return;
    }

    sendJson(res, 404, { error: "NOT_FOUND", message: `没有这个接口：${req.method} ${url.pathname}` });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`${req.method} ${url.pathname} 出错：${message}`);
    sendJson(res, 500, { error: "INTERNAL", message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`课栈 CourseStack 检索服务已启动：http://127.0.0.1:${PORT}`);
  console.log(`  GET http://127.0.0.1:${PORT}/api/health`);
  console.log(`  GET http://127.0.0.1:${PORT}/api/materials/search?q=KVL`);
  console.log(`  POST http://127.0.0.1:${PORT}/api/ask  {"question":"..."}`);
});
