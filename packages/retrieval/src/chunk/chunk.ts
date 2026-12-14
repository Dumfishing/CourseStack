import type { Block, Locator } from "../parse/types.js";

export interface Chunk {
  seq: number;       // 从 1 开始，只用于排序
  text: string;
  locator: Locator;  // 和它来自的那个 Block 完全一致
}

export function chunkBlocks(blocks: Block[], size = 500, overlap = 50): Chunk[] {
  if (size <= overlap) {
    throw new Error("size 必须大于 overlap，否则 start 不会前进，会死循环");
  }
  const out: Chunk[] = [];
  let seq = 0;

  for (const b of blocks) {
    const t = b.text.trim();
    if (!t) continue;

    if (t.length <= size) {
      out.push({ seq: ++seq, text: t, locator: b.locator });
      continue;
    }

    let start = 0;
    while (start < t.length) {
      const end = Math.min(start + size, t.length);
      const piece = t.slice(start, end).trim();
      if (piece) out.push({ seq: ++seq, text: piece, locator: b.locator });
      if (end >= t.length) break;
      start = end - overlap;
    }
  }

  return out;
}