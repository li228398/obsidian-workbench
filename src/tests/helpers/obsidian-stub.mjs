// obsidian 运行时 stub：仅测试用。
// obsidian npm 包是纯类型包（package.json main=""），node 运行时 import 会 resolve 失败；
// 由 test-hooks.mjs 把裸标识符 'obsidian' 指到本文件，导出空类足够测试加载。
// 被测的纯函数（findCalloutRangeInFile / anchorGuard）运行时不碰这些类，所以空实现即可。
export class App {}
export class TFile {}
export class Notice {}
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
export class ItemView {}
export class Vault {}
export class MetadataCache {}
export class Events {}
export class Component {}
// M3-58：`dup-line-menu.ts` 运行时会 `new Menu()` 并逐项 addItem —— 空类会直接崩在
// `addItem is not a function`。这里给最小可用实现：item 链式方法返回自身，菜单记在
// globalThis.__lastMenu 上，单测据此断言文案与顺序（不驱动真实弹窗）。
class StubMenuItem {
  setTitle(t) { this.title = t; return this }
  setIcon(i) { this.icon = i; return this }
  setDisabled(v) { this.disabled = v; return this }
  setChecked(v) { this.checked = v; return this }
  setSubmenu() { return null }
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
export class normalizePath {
  static normalizePath(p) {
    return p
  }
}
