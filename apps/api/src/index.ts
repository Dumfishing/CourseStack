import express from "express";
import cors from "cors";
import { db } from "./db/client";
import { courses } from "./db/schema";

const app = express();
app.use(cors());
app.use(express.json());

app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>有谱</title></head><body style="font-family:system-ui;padding:40px;line-height:1.9">
<h1>✅ 后端已启动</h1>
<p>项目：<b>有谱</b>（学期资料与作业管家）</p>
<p>接口自检：<a href="/api/health">/api/health</a></p>
</body></html>`);
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, data: { name: "有谱", version: "0.1.0", time: new Date().toISOString() } });
});

app.get("/api/courses", async (_req, res) => {
    const rows = await db.select().from(courses);
    res.json({ ok: true, data: rows});
});

app.use((_req, res) => {
  res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "接口不存在", hint: "" } });
});

const port = 8787;
app.listen(port, "127.0.0.1", () => {
  console.log("");
  console.log("  ✅ 后端已启动");
  console.log(`     网页:http://127.0.0.1:${port}`);
  console.log(`     接口:http://127.0.0.1:${port}/api/health`);
  console.log(`     课程:http://127.0.0.1:${port}/api/courses`);
  console.log("");
});