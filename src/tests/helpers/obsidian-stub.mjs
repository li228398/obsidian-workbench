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
export class Menu {}
export class ItemView {}
export class Vault {}
export class MetadataCache {}
export class Events {}
export class Component {}
export class normalizePath {
  static normalizePath(p) {
    return p
  }
}
