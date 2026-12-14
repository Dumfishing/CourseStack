import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Block, FileMeta, ParseResult } from "./types.js";

/** 按空行分段，locator 记"这一段的起始行号"，显示成"第N行" */
export async function parseTxt(abs: string): Promise<ParseResult> {
  const st = await stat(abs);
  const meta: FileMeta = { abs, name: path.basename(abs), ext: "txt", sizeBytes: st.size };

  let text: string;
  try {
    text = (await readFile(abs, "utf8")).replace(/^\uFEFF/, "");
  } catch {
    return { ok: false, meta, code: "FILE_NOT_FOUND", message: "读不到文件" };
  }
  if (text.replace(/\s/g, "").length === 0) {
    return { ok: false, meta, code: "NO_TEXT_LAYER", message: "空文件" };
  }

  const lines = text.split(/\r?\n/);
  const blocks: Block[] = [];
  let buf: string[] = [];
  let startLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line.trim() === "") {
      if (buf.length > 0) {
        blocks.push({ text: buf.join("\n").trim(), locator: { kind: "line", value: startLine } });
        buf = [];
      }
      startLine = i + 2;
    } else {
      if (buf.length === 0) startLine = i + 1;
      buf.push(line);
    }
  }
  if (buf.length > 0) {
    blocks.push({ text: buf.join("\n").trim(), locator: { kind: "line", value: startLine } });
  }
  return { ok: true, kind: "txt", meta, blocks };
}