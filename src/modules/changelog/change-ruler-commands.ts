// 01「变更总览条」命令批（M3-85）：九条，逐条对应旧主类 `main.ts:1095-1199` 的 addCommand。
//
// 这一批的特殊处：命令体都只有几行，**全部是"取 strip 再转手"**，真正的逻辑在
// `ports/01/ui/change-ruler.ts`（91.7KB，本批刚搬入）。所以这里不做任何业务判断，
// 只把三样东西搬到正确的位置：
//   1. `editor.cm`（CodeMirror EditorView）—— 旧代码 `(editor as {cm?: EditorView}).cm`；
//   2. `app.workspace.getActiveFile()` —— 两条书签命令按文件路径存；
//   3. 旧文案的三种 Notice —— 没开总览条 / 当前文档没有改动 / 请先选中内容。
//
// **不合并、不优化**：旧代码里 `jump-to-next-change` 与 `jump-to-prev-change` 是两条独立命令，
// `pin-nav` 的两种失败各有各的提示，这里保持一一对应 —— 合并会让"命令面板里少一条"，
// 对账时又得回头解释。

import { Notice } from "obsidian";
import type { App } from "obsidian";
import type { ModuleContext } from "../../core/modules/contract.ts";
import type { ChangelogEditorPort } from "./public.ts";
import type { LegacyChangelogHost } from "./host/types.ts";
import type { ChangeRulerStripLike } from "./host/types.ts";

/** 宿主上总览条实例的最小面（只列九条命令用到的） */
interface RulerLike {
  getStrip(cm: unknown): ChangeRulerStripLike | undefined;
  openList(): Promise<void> | void;
  diagnose(): Promise<void> | void;
  toggleBookmark(cm: unknown, path: string): boolean;
  clearBookmarks(path: string): number;
  setSearchQuery(cm: unknown, q: string): void;
  clearSearch(cm: unknown): void;
}

const rulerOf = (host: LegacyChangelogHost): RulerLike | null =>
  (host.changeRuler as RulerLike | null | undefined) ?? null;
const appOf = (host: LegacyChangelogHost): App => host.app as unknown as App;

/** 旧代码的最小编辑器面：只取 `cm` 与选区，不引入 CodeMirror 类型 */
interface EditorLike {
  cm?: unknown;
  getSelection?: () => string;
}

const cmOf = (editor: unknown): unknown => (editor as EditorLike | undefined)?.cm;

export interface ChangelogChangeRulerCommandSpec {
  id: string;
  name: string;
  run(host: LegacyChangelogHost, editor: unknown): void | Promise<void>;
}

export const CHANGELOG_CHANGE_RULER_COMMANDS: ChangelogChangeRulerCommandSpec[] = [
  // `main.ts:1097`（Alt+↓）跳到下一处改动
  {
    id: "jump-to-next-change",
    name: "更好的仓库：跳转到下一处改动",
    run: (host, editor) => {
      const cm = cmOf(editor);
      if (cm) rulerOf(host)?.getStrip(cm)?.jumpByDir(1);
    },
  },
  // `main.ts:1106`（Alt+↑）跳到上一处改动
  {
    id: "jump-to-prev-change",
    name: "更好的仓库：跳转到上一处改动",
    run: (host, editor) => {
      const cm = cmOf(editor);
      if (cm) rulerOf(host)?.getStrip(cm)?.jumpByDir(-1);
    },
  },
  // `main.ts:1117`
  {
    id: "change-ruler-open-list",
    name: "更好的仓库：变更总览条：打开本文变更清单",
    run: (host) => {
      void rulerOf(host)?.openList();
    },
  },
  // `main.ts:1122`
  {
    id: "change-ruler-diagnose",
    name: "更好的仓库：变更总览条：诊断为什么没有色块",
    run: (host) => {
      void rulerOf(host)?.diagnose();
    },
  },
  // `main.ts:1131` 钉住 / 取消钉住导航浮条（只作用于当前编辑器，切文件即失效）
  {
    id: "change-ruler-pin-nav",
    name: "更好的仓库：变更导航：钉住 / 取消钉住浮条（保持显示）",
    run: (host, editor) => {
      const cm = cmOf(editor);
      const strip = cm ? rulerOf(host)?.getStrip(cm) : undefined;
      if (!strip) {
        new Notice("变更导航：请先在设置里开启「编辑器右侧变更总览条」");
        return;
      }
      if (!strip.hasChanges()) {
        // 没有改动可导航时钉住是空操作：说清原因，别给"已钉住"的假反馈
        new Notice("变更导航：当前文档没有检测到的改动");
        return;
      }
      const on = strip.togglePinned();
      new Notice(on ? "已钉住浮条：一直显示；再执行本命令可取消" : "已取消钉住：浮条恢复自动收起");
    },
  },
  // `main.ts:1156` 光标行加 / 移书签
  {
    id: "change-ruler-toggle-bookmark",
    name: "更好的仓库：总览条 · 书签（在光标行添加 / 移除）",
    run: (host, editor) => {
      const cm = cmOf(editor);
      const file = appOf(host).workspace.getActiveFile();
      if (!cm || !file) return;
      const added = rulerOf(host)?.toggleBookmark(cm, file.path);
      new Notice(added ? "已添加书签" : "已移除书签");
    },
  },
  // `main.ts:1167`
  {
    id: "change-ruler-clear-bookmarks",
    name: "更好的仓库：总览条 · 清除本文全部书签",
    run: (host) => {
      const file = appOf(host).workspace.getActiveFile();
      if (!file) return;
      const n = rulerOf(host)?.clearBookmarks(file.path) ?? 0;
      new Notice(n ? `已清除 ${n} 个书签` : "本文没有书签");
    },
  },
  // `main.ts:1177` 把选中内容标为搜索命中
  {
    id: "change-ruler-mark-selection",
    name: "更好的仓库：总览条 · 把选中内容标为搜索命中",
    run: (host, editor) => {
      const cm = cmOf(editor);
      if (!cm) return;
      const q = String((editor as EditorLike | undefined)?.getSelection?.() ?? "").trim();
      if (!q) {
        new Notice("请先选中要标记的内容");
        return;
      }
      rulerOf(host)?.setSearchQuery(cm, q);
      new Notice(`已标记「${q.length > 12 ? q.slice(0, 12) + "…" : q}」的命中处`);
    },
  },
  // `main.ts:1192`
  {
    id: "change-ruler-clear-search",
    name: "更好的仓库：总览条 · 清除搜索命中标记",
    run: (host, editor) => {
      const cm = cmOf(editor);
      if (cm) rulerOf(host)?.clearSearch(cm);
    },
  },
];

/**
 * 注册九条命令。**编辑器通道缺失时一条都不注册**（同 M3-84 口径）：
 * 这些命令全是 `editorCallback`，没有编辑器就没有语义，注册空回调等于放假入口。
 */
export function registerChangelogChangeRulerCommands(
  host: LegacyChangelogHost,
  ctx: ModuleContext,
  editor?: ChangelogEditorPort,
): number {
  if (!editor) {
    ctx.log(`变更总览条命令未注册（编辑器通道缺失，${CHANGELOG_CHANGE_RULER_COMMANDS.length} 条）`);
    return 0;
  }
  if (!rulerOf(host)) {
    // 装配根没造出管理器（理论上不会发生）：命令注册了也全是空转，宁可不注册
    ctx.log("变更总览条命令未注册（宿主上没有 changeRuler 实例）");
    return 0;
  }
  let count = 0;
  for (const spec of CHANGELOG_CHANGE_RULER_COMMANDS) {
    editor.registerCommand({
      id: spec.id,
      name: spec.name,
      editorCallback: (editorInstance: unknown) => {
        try {
          void spec.run(host, editorInstance);
        } catch (e) {
          console.error(`[changelog] ${spec.id} 失败:`, e);
          new Notice(`执行失败：${spec.id}（详情见控制台）`);
        }
      },
    });
    count += 1;
  }
  return count;
}
