import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import * as mammoth from "mammoth";
import type { Block, FileMeta, ParseResult } from "./types.js";

export async function parseDocx(abs: string): Promise<ParseResult> {
  const st = await stat(abs);
  const meta: FileMeta = { abs, name: path.basename(abs), ext: "docx", sizeBytes: st.size };

  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch {
    return { ok: false, meta, code: "FILE_NOT_FOUND", message: "读不到文件" };
  }

  try {
    const { value, messages } = await mammoth.extractRawText({ buffer: buf });
    if (messages.length > 0) {
      console.log(`  （docx 警告 ${messages.length} 条，第一条：${messages[0].message}）`);
    }

    // Word 的段落之间是空行；"段号"按抽出来的非空段落顺序，从 1 开始
    const blocks: Block[] = [];
    let n = 0;
    for (const raw of value.split(/\n{2,}/)) {
      const text = raw.replace(/\r/g, "").trim();
      if (!text) continue;
      n += 1;
      blocks.push({ text, locator: { kind: "para", value: n } });
    }

    if (blocks.length === 0) {
      return { ok: false, meta, code: "NO_TEXT_LAYER", message: "Word 里没有可抽取的文字（可能全是图片）" };
    }
    return { ok: true, kind: "docx", meta, blocks };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, meta, code: "PARSE_FAILED", message };
  }
}