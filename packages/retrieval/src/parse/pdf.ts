import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { Block, FileMeta, ParseResult } from "./types.js";

const require = createRequire(import.meta.url);
// Node 下 pdf.js 会禁用 Worker（isNodeJS 分支），workerSrc 只是兜底默认值。
// 打包进 dist 后 pdf.worker.mjs 不在产物里，require.resolve 会抛错，
// 因此容忍失败：解析不到 worker 就跳过，文本抽取不受影响。
let workerPath = "";
try {
  workerPath = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
} catch {
  workerPath = "";
}
if (workerPath) GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

// 中文 PDF 多用 GBK 系 CID 字体：没有 .bcmap，pdf.js 装不出字体，
// 会把整段 CJK 直接丢掉。pdfjs-dist v5 已把 cmaps/standard_fonts 打进包内，
// 外部目录可能不存在（尤其打包后），所以只在目录真实存在时才传入，
// 否则依赖 v5 内置的 CMap 支持（开发态扫描已验证中文抽取正常）。
const PDFJS_ROOT = workerPath ? path.resolve(path.dirname(workerPath), "../..") : "";
const toUrlDir = (dir: string): string => `${dir.split(path.sep).join("/")}/`;
const CMAP_DIR = PDFJS_ROOT ? toUrlDir(path.join(PDFJS_ROOT, "cmaps")) : "";
const FONT_DIR = PDFJS_ROOT ? toUrlDir(path.join(PDFJS_ROOT, "standard_fonts")) : "";
const hasCmaps = CMAP_DIR ? existsSync(CMAP_DIR.slice(0, -1)) : false;
const hasFonts = FONT_DIR ? existsSync(FONT_DIR.slice(0, -1)) : false;

export async function parsePdf(abs: string): Promise<ParseResult> {
  const st = await stat(abs);
  const meta: FileMeta = {
    abs,
    name: path.basename(abs),
    ext: "pdf",
    sizeBytes: st.size,
  };

  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch {
    return { ok: false, meta, code: "FILE_NOT_FOUND", message: "读不到文件" };
  }

  try {
    const doc = await getDocument({
      data: new Uint8Array(buf),
      useSystemFonts: true,
      ...(hasCmaps ? { cMapUrl: CMAP_DIR, cMapPacked: true } : {}),
      ...(hasFonts ? { standardFontDataUrl: FONT_DIR } : {}),
    }).promise;
    try {
      const blocks: Block[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        let text = "";
        for (const it of tc.items) {
          if (!("str" in it)) continue;
          text += it.str;
          if (it.hasEOL) text += "\n";
        }
        text = text.replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        if (text) blocks.push({ text, locator: { kind: "page", value: i } });
        page.cleanup();
      }
      if (blocks.length === 0) {
        return { ok: false, meta, code: "NO_TEXT_LAYER", message: "没有文本层（多半是扫描版）" };
      }
      return { ok: true, kind: "pdf", meta, blocks };
    } finally {
      await doc.destroy();     // 无论成功失败都要释放，否则批量扫会 OOM
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const message = err instanceof Error ? err.message : String(err);
    
    if (name === "PasswordException") {
      return { ok: false, meta, code: "ENCRYPTED", message: "PDF 有密码" };
    }
    if (name === "InvalidPDFException" || /invalid pdf|missing pdf|xref|bad fcheck|not a pdf/i.test(message)) {
      return { ok: false, meta, code: "FILE_BROKEN", message: `文件损坏或不是 PDF：${message.slice(0, 120)}` };
    }
    
    return { ok: false, meta, code: "PARSE_FAILED", message };
  }
}
