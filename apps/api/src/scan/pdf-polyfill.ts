/**
 * pdfjs-dist v5 的 legacy build 在模块顶层 `new DOMMatrix()`（渲染用）。
 * 打包到纯 Node（Electron 33 = Node 20）时没有 DOM，也没有 @napi-rs/canvas，
 * 导入即抛 ReferenceError。本模块只做「文本抽取」，永远不碰渲染路径，
 * 所以这里注入最小 stub，让模块能加载、文本抽取正常工作。
 *
 * 必须在任何 pdfjs 代码被 import 之前执行（esbuild 里保证顺序：此文件最先 import）。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type MatLike = { a: number; b: number; c: number; d: number; e: number; f: number };

class DOMMatrixStub implements MatLike {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;
}

class ImageDataStub {
  constructor(
    public width: number,
    public height: number,
    public data: Uint8ClampedArray = new Uint8ClampedArray(width * height * 4),
  ) {}
}

class Path2DStub {
  addPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  quadraticCurveTo(): void {}
  arc(): void {}
  rect(): void {}
  closePath(): void {}
}

const g = globalThis as any;
if (!g.DOMMatrix) g.DOMMatrix = DOMMatrixStub;
if (!g.ImageData) g.ImageData = ImageDataStub;
if (!g.Path2D) g.Path2D = Path2DStub;
