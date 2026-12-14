import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import type { Block, FileMeta, ParseResult } from "./types.js";

const EOCD_SIG = 0x06054b50;   // 中央目录结束标记
const CEN_SIG = 0x02014b50;    // 中央目录项
const LOC_SIG = 0x04034b50;    // 本地文件头

interface ZipEntry {
  local: number;    // 本地头偏移
  csize: number;    // 压缩后大小
  method: number;   // 0 = 存储，8 = deflate
}

/** 只做一件事：把 zip 的中央目录读成 Map<文件名, 条目>。zip64 不管（PPT 不会那么大） */
function listZip(buf: Buffer): Map<string, ZipEntry> {
  let eocd = -1;
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是 zip：找不到中央目录（可能是 .ppt 老格式，或文件没下完）");

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const map = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== CEN_SIG) throw new Error("中央目录损坏");
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);
    map.set(name, { local, csize, method });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

/** 按条目读出一段内容，deflate 的自己解压 */
function readEntry(buf: Buffer, e: ZipEntry): Buffer {
  if (buf.readUInt32LE(e.local) !== LOC_SIG) throw new Error("本地文件头损坏");
  const nameLen = buf.readUInt16LE(e.local + 26);
  const extraLen = buf.readUInt16LE(e.local + 28);
  const start = e.local + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + e.csize);
  return e.method === 0 ? raw : inflateRawSync(raw);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export async function parsePptx(abs: string): Promise<ParseResult> {
  const st = await stat(abs);
  const meta: FileMeta = { abs, name: path.basename(abs), ext: "pptx", sizeBytes: st.size };

  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch {
    return { ok: false, meta, code: "FILE_NOT_FOUND", message: "读不到文件" };
  }

  try {
    const zip = listZip(buf);
    const slides = [...zip.keys()]
      .map((name) => ({ name, m: /^ppt\/slides\/slide(\d+)\.xml$/.exec(name) }))
      .filter((x): x is { name: string; m: RegExpExecArray } => x.m !== null)
      .map((x) => ({ name: x.name, no: Number(x.m[1]) }))
      .sort((a, b) => a.no - b.no);          // ← 必须按数字排，不能按字符串

    const blocks: Block[] = [];
    for (const s of slides) {
      const xml = readEntry(buf, zip.get(s.name)!).toString("utf8");
      const parts = [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1]!));
      const text = parts.join("\n").replace(/\n{2,}/g, "\n").trim();
      if (!text) continue;                    // 空白页跳过，不 push 空块
      blocks.push({ text, locator: { kind: "slide", value: s.no } });
    }

    if (blocks.length === 0) {
      return { ok: false, meta, code: "NO_TEXT_LAYER", message: "PPT 里没有可抽取的文字（可能全是图片/截图）" };
    }
    return { ok: true, kind: "pptx", meta, blocks };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, meta, code: "PARSE_FAILED", message };
  }
}