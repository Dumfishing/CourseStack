import type { FileKind } from "../parse/types.js";

export type { FileKind };

/** 扫出来的一个文件。D5 入库时，字段就是从这里取的 */
export interface FileEntry {
  rel: string;      // 相对 root，正斜杠，给界面显示
  abs: string;      // 绝对路径，给 fs 用
  ext: FileKind;
  size: number;     // 字节
  mtimeMs: number;  // 改过的文件要重解析，W5 的增量扫描靠它
}