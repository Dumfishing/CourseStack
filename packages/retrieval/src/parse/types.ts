/**
 * 解析层的类型定义（W1-D3）
 * 出处：乙-学习方案 §步骤 5 / 审阅意见 §1.3（DOCX 没有"页"，不能写死 page）
 */

/** 支持的四种格式。加格式只改这一行 + 一个 switch。 */
export type FileKind = "pdf" | "docx" | "pptx" | "txt";

/**
 * 定位方式。DOCX/PPTX 没有"页"，
 * 硬写 [第N页] 会在答辩现场翻不出页来。
 */
export type LocatorKind = "page" | "slide" | "para" | "line";

export interface Locator {
  kind: LocatorKind;
  /** 从 1 开始，不是 0 —— 因为它是给人看的 */
  value: number;
}

/** 一个可检索的最小单元：一段文字 + 它在原文哪儿 */
export interface Block {
  text: string;
  locator: Locator;
}

export interface FileMeta {
  abs: string;
  name: string;
  ext: FileKind;
  sizeBytes: number;
  /** W2 算出来再补，先留空 */
  sha256?: string;
}

/** 失败要能分类，前端才能提示"这份是扫描版，没有文字层" */
export type ParseErrorCode =
  | "FILE_NOT_FOUND"
  | "FILE_TOO_LARGE"
  | "ENCRYPTED"
  | "NO_TEXT_LAYER"
  | "FILE_BROKEN"
  | "UNSUPPORTED_FORMAT"
  | "PARSE_FAILED";

export interface ParseOk {
  ok: true;
  kind: FileKind;
  meta: FileMeta;
  blocks: Block[];
}

export interface ParseErr {
  ok: false;
  meta: FileMeta;
  code: ParseErrorCode;
  message: string;
}

/** 判别联合：看 ok 就知道是哪种，不用再猜 */
export type ParseResult = ParseOk | ParseErr;

/** 渲染引用用：第3页 / 第5张 / 第12段 / 第40行 */
export function locatorLabel(loc: Locator): string {
  switch (loc.kind) {
    case "page":
      return `第${loc.value}页`;
    case "slide":
      return `第${loc.value}张`;
    case "para":
      return `第${loc.value}段`;
    case "line":
      return `第${loc.value}行`;
    default: {
      // 以后有人加了 "sheet" 却忘了改这里，这行会立刻报错
      const never: never = loc.kind;
      return never;
    }
  }
}
