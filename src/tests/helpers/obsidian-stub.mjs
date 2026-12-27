// obsidian 运行时 stub：仅测试用。
// obsidian npm 包是纯类型包（package.json main=""），node 运行时 import 会 resolve 失败；
// 由 test-hooks.mjs 把裸标识符 'obsidian' 指到本文件，导出空类足够测试加载。
// 被测的纯函数（findCalloutRangeInFile / anchorGuard）运行时不碰这些类，所以空实现即可。
export class App {}
// M3-59：`bookmark-store.ts` 里 `import { App, Notice, TFile, PluginManifest }`（PluginManifest 只作类型用，
// 但没写 type 修饰）—— ESM 具名导出校验会因此报「does not provide an export named」。
// build 阶段 esbuild 会擦掉它，生产无影响；stub 补个空类即可让加载链通过。
export class PluginManifest {}
// M3-59：搬入的 `heading-rename-modal.ts` 用到 `setIcon`（值导入），
// stub 缺这个具名导出会让整条 import 链在加载期就报 "does not provide an export named"。
export function setIcon() {}
// M3-87：`task-center-view.ts` 具名导入 `debounce`（真 Obsidian 有），替身缺它会让
// `quick-task-new` 的 import 链（task-quick-add → 任务中心）在加载期就报
// "does not provide an export named 'debounce'"。测试里不验去抖时序，
// 给"立即执行 + 可 cancel"的最小实现即可。
export function debounce(fn, wait = 0, resetTimer = false) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer !== null) clearTimeout(timer);
    if (resetTimer) {
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, wait);
      return;
    }
    fn(...args);
  };
  wrapped.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}
export class TFile {}
export class Notice {
  // M3-85：命令批的失败分支全是 `new Notice("…")`（没开总览条 / 没改动 / 请先选中），
  // 不记文案就只能测"没抛错"，测不出"提示是不是说清了原因"。收集不改任何行为。
  static all = [];
  constructor(message) {
    this.message = String(message ?? "");
    Notice.all.push(this.message);
  }
  setMessage(message) {
    this.message = String(message ?? "");
    Notice.all.push(this.message);
  }
  hide() {}
}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}
export class TAbstractFile {}
export class TFolder {}
export class MarkdownView {}
export class WorkspaceLeaf {}
// M3-52：`locationService.ts` 是 `import { Editor }`（作类型用），
// 但 ESM 静态导入会校验具名导出，缺它整个渲染域单测都加载不了。
export class Editor {}
export class Modal {}
// M3-84：诊断包用 `Platform.isMobile/isWin/...`（值导入，且是对象不是类）。
// 桌面 Windows 的取值，与 smoke 替身保持同一套口径。
export const Platform = {
  isMobile: false,
  isDesktop: true,
  isIosApp: false,
  isAndroidApp: false,
  isMacOS: false,
  isWin: true,
  isLinux: false,
};
export class ItemView {}
export class Vault {}
export class MetadataCache {}
export class Events {}
export class Component {}
// M3-87：`today-panel` 链路（today-data → block-ref-inline）在模块加载期就 `import MarkdownRenderer`，
// 替身缺这个导出会让整条 `open-today-panel` 命令链在 import 阶段就崩（报
// "does not provide an export named 'MarkdownRenderer'"）。真实现只负责把 md 渲染成 DOM，
// 单测不驱动渲染，给最小可用的异步空实现即可。
export const MarkdownRenderer = {
  async render() {},
  async renderMarkdown() {},
  async postProcess() {},
};
// M3-58：`dup-line-menu.ts` 运行时会 `new Menu()` 并逐项 addItem —— 空类会直接崩在
// `addItem is not a function`。这里给最小可用实现：item 链式方法返回自身，菜单记在
// globalThis.__lastMenu 上，单测据此断言文案与顺序（不驱动真实弹窗）。
class StubMenuItem {
  setTitle(t) { this.title = t; return this }
  setIcon(i) { this.icon = i; return this }
  setDisabled(v) { this.disabled = v; return this }
  setChecked(v) { this.checked = v; return this }
  /** M3-59：书签菜单的「移动到文件夹…」用真子菜单，返回一个同样可断言的 Menu */
  setSubmenu() {
    this.submenu = new Menu()
    return this.submenu
  }
  onClick(fn) { this.onClickHandler = fn; return this }
}
export class Menu {
  constructor() {
    this.items = []
    globalThis.__lastMenu = this
  }
  addItem(fn) {
    const item = new StubMenuItem()
    fn(item)
    this.items.push(item)
    return this
  }
  addSeparator() {
    this.items.push({ separator: true })
    return this
  }
  showAtPosition(pos) {
    this.position = pos
    // 子菜单在构造时也会 new Menu()（从而覆盖 __lastMenu），但真正"弹出来"的只有主菜单，
    // 所以这里以"最后一次 showAtPosition"为准，单测拿到的永远是被弹出的那张。
    globalThis.__lastMenu = this
  }
  /** 测试助手：按标题找菜单项 */
  findItem(title) {
    return this.items.find((i) => i.title === title)
  }
}
// M3-54：`ui/completion-suggest.ts` 里 `class VaultCompletionSuggest extends EditorSuggest`、
// `class CompletionManualModal extends SuggestModal`。类定义在**模块求值时就执行**，
// 基类缺失 → "Class extends value undefined"，整个 bundle 连顶层都过不去（同 M3-52 的 MarkdownRenderChild）。
// 只给空类：单测不驱动补全弹窗，冒烟只数注册数。
export class EditorSuggest {}
export class SuggestModal {}
/**
 * M3-76：`ui/folder-suggest.ts` 里 `class FolderSuggest extends AbstractInputSuggest`
 * —— 与上面两个同理，基类缺失是模块求值期就炸（"Class extends value undefined"）。
 * 动作批的 `createInCaptureBox` 会牵到它，所以补一个空类；单测不驱动下拉。
 */
export class AbstractInputSuggest {}
/**
 * M3-78：`backends/snapshot-store.ts` 是 `import { DataAdapter, normalizePath } from "obsidian"`
 * —— `DataAdapter` 是**值导入**（旧代码用它做 `instanceof` 判"本地文件系统适配器"），
 * TS 不会擦掉。缺这个导出，单测在模块求值期就报 "does not provide an export named"。
 * 单测不驱动真实适配器，所以是空类。
 */
export class DataAdapter {}
/** 同上：`ui/export.ts` 判"绝对路径导出目录"时用 `instanceof FileSystemAdapter` */
export class FileSystemAdapter extends DataAdapter {
  getBasePath() {
    return ""
  }
}
// 真 Obsidian 的 normalizePath 是可调用函数；部分旧代码/测试可能按类取静态，这里挂一个同名静态属性兼容两种用法
export function normalizePath(p) {
  return String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "");
}
normalizePath.normalizePath = normalizePath;
