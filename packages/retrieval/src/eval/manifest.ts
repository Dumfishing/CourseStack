import { readFile } from "node:fs/promises";
import path from "node:path";

export const SAMPLES_ROOT = "D:\\xueqi\\eval-samples";

export type Role = "normal" | "scanned" | "broken";
export type Format = "pdf" | "docx" | "pptx" | "txt";
export type LocatorKindName = "page" | "para" | "slide" | "line";

export interface ExpectOk {
  ok: true;
  minChars: number;
  minBlocks: number;
  locator: LocatorKindName;
}
export interface ExpectFail {
  ok: false;
  code: string;
}

export interface Sample {
  id: string;
  file: string;
  course: string;
  format: Format;
  role: Role;
  bytes: number;
  expect: ExpectOk | ExpectFail;
}

export interface Manifest {
  dataset: string;
  builtAt: string;
  labeler: string;
  blindLabeler?: string;
  samples: Sample[];
}

export async function loadManifest(root = SAMPLES_ROOT): Promise<{ manifest: Manifest; absOf: (s: Sample) => string }> {
  const file = path.join(root, "manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as Manifest;

  if (!Array.isArray(manifest.samples) || manifest.samples.length === 0) {
    throw new Error(`${file} 里没有 samples`);
  }
  const ids = new Set<string>();
  for (const s of manifest.samples) {
    if (ids.has(s.id)) throw new Error(`manifest 里 id 重复：${s.id}`);
    ids.add(s.id);
    if (!s.file.startsWith(s.id)) throw new Error(`文件名不以 id 开头：${s.id} → ${s.file}`);
  }
  return { manifest, absOf: (s: Sample) => path.join(root, s.file) };
}