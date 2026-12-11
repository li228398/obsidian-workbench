/**
 * 供 `perf/bundle-scan.mjs` 在 Node 里打桩用的最小 obsidian 形状。
 * 只覆盖被测纯函数在实际调用链上用到的符号；缺的符号按需补，别复制真实实现。
 */
export class TFile {
  path = ''
  stat = { mtime: 0, ctime: 0, size: 0 }
}
export class TAbstractFile {}
export class App {}
export class Plugin {}
export class Modal {}
export class Menu {}
export class Notice {
  constructor(_msg?: string, _timeout?: number) {}
}
export class Platform {
  static isMobile = false
}
export function setIcon(_el: unknown, _icon: string): void {}
export function normalizePath(p: string): string {
  return p
}