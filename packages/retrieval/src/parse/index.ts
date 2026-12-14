import { stat } from "node:fs/promises";
import path from "node:path";
import { parsePdf } from "./pdf.js";
import { parseDocx } from "./docx.js";
import { parseTxt } from "./txt.js";
import type { FileKind, ParseResult } from "./types.js";
import { parsePptx } from "./pptx.js";


export async function parseFile(abs: string, kind: FileKind): Promise<ParseResult> {
  try {
    await stat(abs);
  } catch {
    return {
      ok: false,
      meta: { abs, name: path.basename(abs), ext: kind, sizeBytes: 0 },
      code: "FILE_NOT_FOUND",
      message: "文件不存在或路径不对",
    };
  }

  switch (kind) {
    case "pdf":
      return parsePdf(abs);
    case "docx":
      return parseDocx(abs);
    case "txt":
      return parseTxt(abs);
    case "pptx": 
      return parsePptx(abs);
    default: {
      const never: never = kind;
      return never;
    }
  }
}