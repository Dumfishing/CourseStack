import { openDb } from "../db/db.js";
import { searchWithFallback } from "../search/query.js";
import { QUESTIONS } from "./questions.js";

const db = openDb();
const qs = QUESTIONS.filter((q) => q.inScope).map((q) => q.q);

const chunks = Number((db.prepare("SELECT count(1) AS n FROM chunks").get() as any).n);
const terms = Number((db.prepare("SELECT count(1) AS n FROM chunk_terms").get() as any).n);

searchWithFallback(db, qs[0]!, { limit: 5 });      // 热身

const ms: number[] = [];
for (const q of qs) {
  const t0 = performance.now();
  searchWithFallback(db, q, { limit: 5 });
  ms.push(performance.now() - t0);
}
ms.sort((a, b) => a - b);
const pick = (p: number): number => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))]!;

console.log(`chunks=${chunks}  chunk_terms=${terms}`);
console.log(`查询 ${ms.length} 次：p50=${pick(0.5).toFixed(1)}ms  p95=${pick(0.95).toFixed(1)}ms  max=${ms[ms.length - 1]!.toFixed(1)}ms`);
db.close();