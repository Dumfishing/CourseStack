# 评测

规划质量与执行成功率的评测集和脚本。

## 文件

| 文件 | 说明 |
|---|---|
| `instructions.csv` | 训练集 10 条。调 prompt 时反复看的就是这批 |
| `holdout.csv` | 留出集 20 条。调优期间**不要打开**，只在阶段性节点跑 |
| `manage.csv` | 任务管理集 7 条。11 工具版新增，覆盖 `list_tasks` / `set_task_status` / `delete_task` |
| `eval.ts` | 意图准确率 / 首工具准确率 |
| `log.md` | 迭代记录（每轮改了什么、分数怎么变） |
| `评测报告.md` | 结论、失败分析、已知限制 |

## 跑法

在 `apps/api` 目录下：

```bash
npx tsx src/eval/eval.ts                    # 默认跑留出集
npx tsx src/eval/eval.ts instructions.csv   # 跑训练集
npx tsx src/eval/eval.ts manage.csv         # 跑任务管理集
```

需要 `.env` 里配好 `LLM_API_KEY`（可选 `LLM_BASE_URL`、`LLM_MODEL`）。

## 判分口径

```
正确 = 意图命中 AND 首个工具命中（或命中 CSV 的 alt_first_tool 列）
澄清类 = intent 为 unknown AND clarify 非空（不看工具）
```

## 为什么要分训练集和留出集

对着同一批题目反复调 prompt，分数一定会涨，但涨的是"记住这些题"，不是"能力"。

判据看**两个集的差值**：差值大说明过拟合，差值稳定说明学到的是规律。

实测：参考版 100%/95%（差 5），另一版 90%/85%（差 5）——差值一致，说明后者虽然弱一点但没背题。

## 当前状态

- 本仓库工具集为 **22 个**：8 个基础工具 + `list_tasks` / `delete_task` / `set_task_status` / `update_task` / `rename_material` / `delete_material` / `add_course` / `rename_course` / `delete_course` / `list_schedule_slots` / `update_schedule_slot` / `delete_schedule_slot` / `list_reports` / `delete_report`
- `instructions.csv` / `holdout.csv` 的首工具期望已按新工具集修订，歧义用例用 `alt_first_tool` 登记可接受替代项
- `manage.csv` 为新增的任务管理用例集
- 三组 37 条已重跑：意图 / 首工具 / 综合均 100%（详见 `docs/评测报告.md`）

## 待补

- 端到端完成率评测（依赖执行接口，建议走 HTTP 调用 `/api/runs/:id/execute`）
- 5 人对照实验数据
