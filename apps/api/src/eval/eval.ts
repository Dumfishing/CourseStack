// ============================================================
// 评测：意图准确率 / 首工具准确率
//
// 用法（在 apps/api 目录下）：
//   npx tsx src/eval/eval.ts                    # 默认跑留出集 20 条
//   npx tsx src/eval/eval.ts instructions.csv   # 跑训练集 10 条
//
// 前置：.env 里配好 LLM_API_KEY（以及可选的 LLM_BASE_URL / LLM_MODEL）。
// ============================================================

import { readFileSync } from "node:fs";
import { makePlan } from "../agent";

interface Row {
  id: string;
  instruction: string;
  expect_intent: string;
  expect_first_tool: string;
  note: string;
  /** 语义上同样合理的首工具（可选）；补齐 list_tasks 后有些用例两种起点都对 */
  alt_first_tool?: string;
}

/** 极简 CSV 解析：按逗号切，不处理引号包裹（用例里没有英文逗号） */
function parseCsv(text: string): Row[] {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row: Record<string, string> = {};
    header.forEach((k, i) => {
      row[k] = (cells[i] ?? "").trim();
    });
    return row as unknown as Row;
  });
}

function firstTool(plan: { steps: { tool: string }[] }): string {
  return plan.steps?.[0]?.tool ?? "";
}

async function main() {
  const file = process.argv[2] ?? "holdout.csv";
  const csvPath = new URL(file, import.meta.url);
  const rows = parseCsv(readFileSync(csvPath, "utf8"));

  console.log(`用例文件：${file}`);
  console.log(`共 ${rows.length} 条，开始跑……\n`);

  let intentPass = 0;
  let toolPass = 0;
  let bothPass = 0;
  let crashed = 0;
  const failures: string[] = [];

  for (const row of rows) {
    process.stdout.write(`${row.id} … `);

    let plan: any;
    try {
      plan = await makePlan(row.instruction);
    } catch (e) {
      crashed++;
      console.log("💥 生成失败");
      failures.push(
        `${row.id}「${row.instruction}」→ 生成失败：${e instanceof Error ? e.message.slice(0, 120) : String(e)}`
      );
      continue;
    }

    const actualIntent = String(plan.intent ?? "");
    const actualTool = firstTool(plan);
    const actualClarify = Array.isArray(plan.clarify) ? plan.clarify.length : 0;

    const intentOk = actualIntent === row.expect_intent;
    // 澄清类不看工具，只要求真的问了问题
    const toolOk =
      row.expect_intent === "unknown"
        ? actualClarify > 0
        : actualTool === row.expect_first_tool ||
          (!!row.alt_first_tool && actualTool === row.alt_first_tool);

    if (intentOk) intentPass++;
    if (toolOk) toolPass++;
    if (intentOk && toolOk) bothPass++;

    const desc = `intent=${actualIntent} 首工具=${actualTool || "（无）"}${
      row.expect_intent === "unknown" ? ` 澄清=${actualClarify} 条` : ""
    }`;

    if (intentOk && toolOk) {
      console.log(`✅ ${desc}`);
    } else {
      console.log(`❌ ${desc}`);
      const expect =
        row.expect_intent === "unknown"
          ? "intent=unknown + 澄清非空"
          : `intent=${row.expect_intent} 首工具=${row.expect_first_tool}`;
      failures.push(`${row.id}「${row.instruction}」\n    期望：${expect}\n    实际：${desc}`);
    }
  }

  const total = rows.length;
  const pct = (n: number) => ((n / total) * 100).toFixed(1);

  console.log("\n========== 汇总 ==========");
  console.log(`生成失败      ${crashed}/${total}`);
  console.log(`意图准确率    ${intentPass}/${total}   ${pct(intentPass)}%`);
  console.log(`首工具准确率  ${toolPass}/${total}   ${pct(toolPass)}%`);
  console.log(`综合准确率    ${bothPass}/${total}   ${pct(bothPass)}%   ← 验收指标（目标 ≥85%）`);

  if (failures.length > 0) {
    console.log("\n========== 没过的用例 ==========");
    failures.forEach((f) => console.log("- " + f));
  }
}

main().catch((e) => {
  console.error("跑分失败：", e instanceof Error ? e.message : e);
  process.exit(1);
});
