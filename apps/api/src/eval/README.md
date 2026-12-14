# 评测

规划质量与执行成功率的评测集和脚本。

## 文件

| 文件 | 说明 |
|---|---|
| `instructions.csv` | 训练集 10 条。调 prompt 时反复看的就是这批 |
| `holdout.csv` | 留出集 20 条。调优期间**不要打开**，只在阶段性节点跑 |
| `eval.ts` | 意图准确率 / 首工具准确率 |
| `log.md` | 迭代记录（每轮改了什么、分数怎么变） |
| `评测报告.md` | 结论、失败分析、已知限制 |

## 跑法

在 `apps/api` 目录下：

```bash
npx tsx src/eval/eval.ts                    # 默认跑留出集
npx tsx src/eval/eval.ts instructions.csv   # 跑训练集
```

需要 `.env` 里配好 `LLM_API_KEY`（可选 `LLM_BASE_URL`、`LLM_MODEL`）。

## 判分口径

```
正确 = 意图命中 AND 首个工具命中
澄清类 = intent 为 unknown AND clarify 非空（不看工具）
```

## 为什么要分训练集和留出集

对着同一批题目反复调 prompt，分数一定会涨，但涨的是"记住这些题"，不是"能力"。

判据看**两个集的差值**：差值大说明过拟合，差值稳定说明学到的是规律。

实测：参考版 100%/95%（差 5），另一版 90%/85%（差 5）——差值一致，说明后者虽然弱一点但没背题。

## 当前状态

- 用例和文档来自 `agent-runtime-v1`（丙的个人实现，工具集为 8 个课程资料类工具）
- **本仓库的工具集是 5 个作业任务类工具**（`list_tasks` / `set_task_status` / `delete_task` 等）
- 因此 `instructions.csv` / `holdout.csv` 的 `expect_first_tool` **需要按新工具集重写**
- `eval.ts` 已适配本仓库的 `makePlan` 签名，可直接跑；数字待重跑后更新

## 待补

- 端到端完成率评测（依赖执行接口，建议走 HTTP 调用 `/api/runs/:id/execute`）
- 按 5 个工具重写用例的 `expect_first_tool`
