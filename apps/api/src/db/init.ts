import { ensureSchema } from "./bootstrap";

await ensureSchema();

console.log("✅ 建表完成（courses、tasks、operations、runs、steps、materials、schedule_slots、reports）");
