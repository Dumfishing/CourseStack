import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as path from "node:path";
import * as fs from "node:fs";
import * as schema from "./schema";

// 数据目录优先级：
//   1. 环境变量 XUEQI_DATA_DIR（桌面端传入 %APPDATA%\...）
//   2. 开发态：项目根 data/
const dataDir = process.env.XUEQI_DATA_DIR
  ? process.env.XUEQI_DATA_DIR
  : path.resolve(process.cwd(), "../../data");

fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, "app.db");
const client = createClient({ url: `file:${dbPath}` });

export const db = drizzle(client, { schema });
export { client, dbPath, dataDir };
