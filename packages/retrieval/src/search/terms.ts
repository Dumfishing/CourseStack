/**
 * 检索项（term）怎么切。
 *
 * 中文：两字一组（"循环结构" → 循环 / 环结 / 结构）
 * 英文：按非字母数字切开、转小写、整词保留
 *
 * 只做三件事：归一化 → 切 term → 去重。不做词干、不做同义词、不做权重。
 */

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const ASCII_ALNUM = /[a-z0-9]/;

/**
 * 纯虚词（单字）。只用来丢掉"整词都是虚词"的 bigram，
 * 不删单字本身 —— 否则 "第三章" 会被拆成 "章"，段号就找不回来了。
 */
const STOP_CHARS = new Set(
  "的了是在我你他她它们这那个有和与就都也很吗呢吧啊呀么什怎为以及或但而被把给让到从对上下中里着过地得之其该等请问".split(""),
);

/** 英文虚词：整词丢掉。宁可少丢，也不要丢技术词（"no" 留着，"not" 丢掉）。 */
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "to", "in", "is", "are", "was", "were", "and", "or",
  "for", "on", "with", "what", "how", "why", "when", "which", "who", "whom",
  "this", "that", "these", "those", "it", "be", "do", "does", "did", "can",
  "i", "you", "we", "they", "from", "by", "as", "at", "if", "not", "no",
]);

/** 全角转半角、英文转小写。NFKC 会把 "ＫＶＬ"、全角括号、全角字母统一掉。 */
export function normalizeText(s: string): string {
  return s.normalize("NFKC").toLowerCase();
}

/** 切出所有 term（可能重复，调用方要自己 unique） */
export function extractTerms(text: string): string[] {
  const s = normalizeText(text);
  const out: string[] = [];
  let run = "";
  let kind: "" | "cjk" | "ascii" = "";

  const flush = (): void => {
    if (!run) return;
    if (kind === "cjk") {
      if (run.length === 1) {
        if (!STOP_CHARS.has(run)) out.push(run);
      } else {
        for (let i = 0; i + 1 < run.length; i++) {
          const bg = run.slice(i, i + 2);
          // "这个" "的话" 这种两个虚词拼出来的 bigram 没有信息量
          if (STOP_CHARS.has(bg[0]) && STOP_CHARS.has(bg[1])) continue;
          out.push(bg);
        }
      }
    } else if (run.length >= 2 && !STOP_WORDS.has(run)) {
      out.push(run);           // 单字母（a / x / 3）不当 term
    }
    run = "";
    kind = "";
  };

  for (const ch of s) {
    if (CJK.test(ch)) {
      if (kind !== "cjk") flush();
      kind = "cjk";
      run += ch;
    } else if (ASCII_ALNUM.test(ch)) {
      if (kind !== "ascii") flush();
      kind = "ascii";
      run += ch;
    } else {
      flush();                 // 空格、标点、换行都当分隔符
    }
  }
  flush();
  return out;
}

/** 同一块里 "循环" 出现 5 次，只记一次（倒排表是"在哪块"，不是"出现几次"） */
export function uniqueTerms(text: string): string[] {
  return [...new Set(extractTerms(text))];
}