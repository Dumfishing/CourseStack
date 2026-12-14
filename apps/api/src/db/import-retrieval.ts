/**
 * 把乙的 retrieval 解析库（packages/retrieval/data/xueqi.db）里的资料导入主库 materials 表，
 * 让主系统的 8 个工具（search_materials / read_material_text / extract_todos / move_material）能真正用起来。
 *
 * 幂等：id 固定为 "rm-" + retrieval 的 INTEGER id，重复跑只是覆盖。
 * 跑法：pnpm -F @xueqi/api db:import
 */
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, inArray } from "drizzle-orm";
import { db } from "./client";
import { courses, materials, materialChunks } from "./schema";

const here = path.dirname(fileURLToPath(import.meta.url));
const RETRIEVAL_DB =
  process.env.RETRIEVAL_DB ??
  path.resolve(here, "../../../../packages/retrieval/data/xueqi.db");

interface RetMaterial {
  id: number;
  name: string;
  ext: string;
  size_bytes: number;
  rel: string;
  status: string;
}

interface RetChunk {
  material_id: number;
  seq: number;
  text: string;
  locator_kind: string;
  locator_value: number;
}

/** 与乙的 locatorLabel 一致：page→第X页 / slide→第X张 / para→第X段 / line→第X行 */
function labelOf(kind: string, value: number): string {
  switch (kind) {
    case "page":
      return `第${value}页`;
    case "slide":
      return `第${value}张`;
    case "para":
      return `第${value}段`;
    case "line":
      return `第${value}行`;
    default:
      return `${kind}${value}`;
  }
}

const ret = new DatabaseSync(RETRIEVAL_DB);
const mats = ret
  .prepare("SELECT id, name, ext, size_bytes, rel, status FROM materials WHERE status = 'ok' ORDER BY id")
  .all() as unknown as RetMaterial[];
const chunks = ret
  .prepare(
    "SELECT material_id, seq, text, locator_kind, locator_value FROM chunks ORDER BY material_id, seq",
  )
  .all() as unknown as RetChunk[];
ret.close();

const cs = await db.select().from(courses);
const pickCourse = (relPath: string) => {
  const hit = cs.find((c: { name: string }) => relPath.includes(c.name));
  return hit?.id ?? cs[0]?.id ?? null;
};

const byMaterial = new Map<number, string[]>();
for (const c of chunks) {
  const arr = byMaterial.get(c.material_id) ?? [];
  arr.push(c.text);
  byMaterial.set(c.material_id, arr);
}

const keepIds: string[] = [];
const now = new Date().toISOString();
let inserted = 0;

for (const m of mats) {
  const courseId = pickCourse(m.rel);
  if (!courseId) {
    console.warn("⚠️ 主库没有课程，跳过导入（先跑 db:init / 启动一次服务）");
    process.exit(1);
  }
  const id = `rm-${m.id}`;
  keepIds.push(id);
  const content = (byMaterial.get(m.id) ?? []).join("\n\n");
  const row = {
    id,
    courseId,
    title: m.name,
    folderId: null as string | null,
    tag: "资料导入",
    ext: m.ext,
    size: m.size_bytes,
    content,
    createdAt: now,
  };
  await db
    .insert(materials)
    .values(row)
    .onConflictDoUpdate({
      target: materials.id,
      set: {
        courseId: row.courseId,
        title: row.title,
        tag: row.tag,
        ext: row.ext,
        size: row.size,
        content: row.content,
      },
    });
  inserted++;
}

// 清理 retrieval 里已不存在的旧导入（只动 rm- 前缀的，不碰种子/手建资料）
const existing = await db
  .select({ id: materials.id })
  .from(materials)
  .where(eq(materials.tag, "资料导入"));
const stale = existing.map((r) => r.id).filter((id) => !keepIds.includes(id));
if (stale.length) {
  await db.delete(materials).where(inArray(materials.id, stale));
}

// ===== 分块：把乙的 chunks（带定位标签）也导入主库，供问答引用 =====
await db.delete(materialChunks);
const chunkRows = chunks
  .filter((c) => keepIds.includes(`rm-${c.material_id}`))
  .map((c) => ({
    id: `rm-${c.material_id}-${c.seq}`,
    materialId: `rm-${c.material_id}`,
    seq: c.seq,
    text: c.text,
    label: labelOf(c.locator_kind, c.locator_value),
    locatorKind: c.locator_kind,
    locatorValue: c.locator_value,
  }));
for (let i = 0; i < chunkRows.length; i += 100) {
  await db.insert(materialChunks).values(chunkRows.slice(i, i + 100));
}

console.log(`✅ 导入 ${inserted} 份资料、${chunkRows.length} 个分块（来源 ${RETRIEVAL_DB}）`);
console.log(`   清理过期 ${stale.length} 份`);
