import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as path from "node:path";
import * as fs from "node:fs";
import * as schema from "./schema";

const dbPath = path.resolve(process.cwd(), "../../data/app.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const client = createClient({ url: `file:${dbPath}` });
export const db = drizzle(client, { schema });
export { client }