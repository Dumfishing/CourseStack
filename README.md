# 课栈 CourseStack

面向大学生的可控式 AI 学习资料与作业管家。

> 内部代号说明：仓库目录 `xueqi-butler`、包名 `@xueqi/*`、环境变量 `XUEQI_DATA_DIR`、appId `com.xueqi.butler` 沿用项目初期代号（xueqi = 学期）。产品名称为 **课栈 CourseStack**。

## 快速开始

```powershell
# 1) 安装依赖
pnpm install

# 2) 建表（幂等）
pnpm -F @xueqi/api db:init

# 3) 启动后端
pnpm dev                       # http://127.0.0.1:8787

# 或：启动桌面版（自动拉起后端并开窗）
pnpm -F @xueqi/desktop dev
```

## 资料模块（乙的 retrieval 包）

资料扫描已内置到主 API（开发态与打包版均可用），直接在「资料」页用「扫描导入」按钮，或调接口：

```powershell
# 命令行扫描目录并建索引（乙的独立包，开发态）
pnpm -F @xueqi/retrieval scan "C:\path\to\materials" --reset

# 把解析结果导入主库（让 22 个工具操作真实资料）
pnpm -F @xueqi/api db:import

# 检索服务（问答，需要 packages/retrieval/.env 配 LLM key）
pnpm -F @xueqi/retrieval server
```

主 API 提供 `POST /api/scan`（`{ root, courseId? }`），复用乙的解析/切块、直接写入主库 `materials` + `material_chunks`，不依赖 `node:sqlite`，打包版可用。

## 评测

```powershell
pnpm -F @xueqi/api exec tsx src/eval/eval.ts                # 留出集 20 条
pnpm -F @xueqi/api exec tsx src/eval/eval.ts instructions.csv
pnpm -F @xueqi/api exec tsx src/eval/eval.ts manage.csv     # 任务管理集 7 条
```

## 打包桌面端

```powershell
pnpm -F @xueqi/api build
pnpm -F @xueqi/desktop build
Copy-Item "apps\api\dist\index.js" "apps\desktop\build\runtime\index.js" -Force
Copy-Item "apps\api\public" "apps\desktop\build\runtime\public" -Recurse -Force
cd apps\desktop\build\runtime; npm install --omit=dev        # 平铺安装运行时依赖（含 mammoth）
cd ..\..\..
pnpm -F @xueqi/desktop exec electron-builder --win
robocopy "apps\desktop\build\runtime" "apps\desktop\dist\win-unpacked\resources\api" /E
```

产物：`apps/desktop/dist/win-unpacked/课栈.exe`（数据存于 `%APPDATA%\@xueqi\desktop\app.db`）。

## 目录结构

```
apps/api/            后端 API + 工具层 + 智能层 + 前端静态页（public/）
apps/desktop/        Electron 主进程与打包配置
packages/shared/     契约包（类型、zod 校验、工具定义）
packages/retrieval/  资料扫描 / 解析 / 分块 / 检索 / 问答（独立包）
demo-materials/      演示资料（5 份课程文件）
docs/                技术设计文档、评测报告、概要介绍、PPT 大纲、视频脚本
```

## 核心机制

- **计划先行**：自然语言 → 结构化计划（不执行）→ 用户确认 → 执行
- **确认闸门**：`requiresConfirm` 工具服务端挂起，等人工确认或跳过
- **快照撤销**：写操作前存 before 快照，逆序回滚，可撤销单步与整体
- **受控工具集**：22 个带 zod 参数校验的工具，AI 不能直接访问数据库

详见 `docs/技术设计文档.md`。
