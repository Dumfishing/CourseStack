import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { Block, FileMeta, ParseResult } from "./types.js";

const require = createRequire(import.meta.url);
const workerPath = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

// 中文 PDF 多用 GBK 系 CID 字体：没有 .bcmap，pdf.js 装不出字体，
// 会把整段 CJK 直接丢掉 —— 结果是"解析成功"但只剩数字和英文。
// 路径必须是本地路径：Node 分支的 fetchData 就是 fs.readFile(url)，
// 给 file:// URL 一样读不到（会报 Unable to load CMap data）。
// 另外 pdf.js 会校验结尾必须是 "/"，所以这里统一成正斜杠，别用 path.sep。
const PDFJS_ROOT = path.resolve(path.dirname(workerPath), "../..");
const toUrlDir = (dir: string): string => `${dir.split(path.sep).join("/")}/`;
const CMAP_DIR = toUrlDir(path.join(PDFJS_ROOT, "cmaps"));
const FONT_DIR = toUrlDir(path.join(PDFJS_ROOT, "standard_fonts"));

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
      cMapUrl: CMAP_DIR,
      cMapPacked: true,
      standardFontDataUrl: FONT_DIR,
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
