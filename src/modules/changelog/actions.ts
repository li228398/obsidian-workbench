// 01（更好的仓库）的**动作类**命令（M3-76 / B2-2 起）。
//
// 与 `commands.ts` 的视图表分开：那边一条命令就是"开个视图"，表能纯数据化；这边每条都要
// 真调一个业务函数（写正文、改设置、拉视图实例上的方法），关键性在"函数签名对不对、异常有没有
// 吞掉"，所以用 `run()` 直接挂实现，不搞通用 switch。
//
// 三条纪律：
//   1. **能调搬入件就调搬入件**（`createInCaptureBox` / `undoLastExportBatch` / `markReadingProgress`…），
//      不在模块层重写业务；模块层只做"拿不到的能力转换"（view 实例方法探测、Notice 通道）。
//   2. **不注册做不到的命令**。旧名册里依赖 `changeSource` / `snapshot` / `outlineCapture` /
//      `popBulkUndo` 的那些，合一里后端还没搬，注册了就是点了没反应的假命令 —— 留到后端搬迁批。
//   3. 文案照抄 legacy，含「更好的仓库：」前缀（同视图批的理由）。

import { emptyTaskLine, selectionToTaskLines } from "./ports/01/core/quick-task.ts";
import { dateKey } from "./ports/01/utils/date.ts";
import { createInCaptureBox } from "./ports/01/capture-inbox.ts";
import { undoLastExportBatch } from "./ports/01/commands/export-batch-write.ts";
import {
  jumpToLastRead,
  markReadingProgress,
  reconcileReadingProgress,
} from "./ports/01/commands/mark-progress.ts";
import type { RegisterCommandFn } from "./commands.ts";

/** 编辑器最小面：只要命令真正用到的那几个方法，避免把 obsidian 的 Editor 拖进模块层 */
export interface EditorLike {
  getSelection?(): string;
  getCursor(): { line: number; ch: number };
  getLine(line: number): string;
  replaceRange(text: string, from: { line: number; ch: number }): void;
  replaceSelection?(text: string): void;
  setCursor(pos: { line: number; ch: number }): void;
}

/** 动作命令的外部依赖；`host` 是"长得像旧插件"的装配体，ports 里的函数直接吃它 */
export interface ChangelogActionDeps {
  host: unknown;
  /** 取某个已打开视图的实例（视图方法探测用；没开就 undefined） */
  getView(type: string): unknown;
  notice(message: string, timeout?: number): void;
  openView(view: string, opts?: { side?: "main" | "left" | "right"; tab?: string }): Promise<void>;
}

export interface ChangelogActionCommandSpec {
  id: string;
  name: string;
  /** true = 走 editorCallback（Obsidian 触发时把 editor 传进来；没有活动编辑器则不在面板里出现） */
  needsEditor?: boolean;
  run(deps: ChangelogActionDeps, editor?: EditorLike): void | Promise<void>;
}

/** 当前打开笔记的路径（`addSavedPhrase` 的 sourcePath 用；拿不到就不传，不编一个假路径） */
function activePath(host: unknown): string | undefined {
  const ws = (host as { app?: { workspace?: { getActiveFile?: () => { path?: string } | null } } }).app
    ?.workspace;
  return ws?.getActiveFile?.()?.path;
}

/**
 * 快速插入待办：照抄 legacy `commands/register.ts:191` 的 `insertTask`。
 *
 * 任务真源在正文，命令只负责把 `- [ ]` 行写进当前笔记：带 `[created:: 今天]`，插在光标行**下一行**，
 * 缩进沿用当前行（顺手能写成子任务）；有选中文本时优先转成任务行。
 */
function insertTask(editor: EditorLike, mode: "empty" | "selection", notice: ChangelogActionDeps["notice"]): void {
  const today = dateKey(new Date());
  const sel = mode === "selection" ? (editor.getSelection?.() ?? "") : "";
  if (sel.trim()) {
    editor.replaceSelection?.(selectionToTaskLines(sel, { today }).join("\n"));
    return;
  }
  if (mode === "selection") {
    notice("更好的仓库：请先在编辑器里选中一段文本");
    return;
  }
  const cur = editor.getCursor();
  const curLine = editor.getLine(cur.line) ?? "";
  const indent = /^(\s*)/.exec(curLine)?.[1] ?? "";
  editor.replaceRange(`\n${indent}${emptyTaskLine(today)}`, { line: cur.line, ch: curLine.length });
  // 光标停在 `- [ ] ` 之后：直接打标题，日期已等在行尾
  editor.setCursor({ line: cur.line + 1, ch: indent.length + "- [ ] ".length });
}

/**
 * 频道切换：旧实现的要点是"视图没开就先开，再让视图自己换"——否则用户按了命令，
 * 视图没开就**静默什么都不发生**。`activateView` 已 await 到 leaf 建好，这里同序。
 */
async function cycleChannel(deps: ChangelogActionDeps, dir: 1 | -1): Promise<void> {
  try {
    await deps.openView("vault-changelog-channel");
    const view = deps.getView("vault-changelog-channel") as
      | { cycleChannel?: (d: 1 | -1) => void }
      | undefined;
    view?.cycleChannel?.(dir);
  } catch {
    /* 打开失败不弹错（命令面板不该因视图异常中断），视图侧已记日志 */
  }
}

/**
 * 补录大纲条目：先开「时间跨文档大纲」，再让视图弹自己的"逐条预览确认"。
 * 视图可能刚建，`openView` 已 await 到 setViewState 完成；仍留一帧，避免 onOpen 里的方法还没挂上。
 */
async function backfillOutlineEntries(deps: ChangelogActionDeps): Promise<void> {
  await deps.openView("vault-changelog-outline-by-date", { side: "right" });
  setTimeout(() => {
    const view = deps.getView("vault-changelog-outline-by-date") as
      | { openBackfill?: () => Promise<void> }
      | undefined;
    void view?.openBackfill?.();
  }, 60);
}

export const CHANGELOG_ACTION_COMMANDS: ChangelogActionCommandSpec[] = [
  // legacy `register.ts:206`
  {
    id: "quick-task-insert",
    name: "更好的仓库：插入待办（带今天日期）",
    needsEditor: true,
    run: (deps, editor) => {
      if (!editor) return deps.notice("请先打开一篇笔记");
      insertTask(editor, "empty", deps.notice);
    },
  },
  // `:212`
  {
    id: "quick-task-from-selection",
    name: "更好的仓库：把选中文本转成待办（带今天日期）",
    needsEditor: true,
    run: (deps, editor) => {
      if (!editor) return deps.notice("请先打开一篇笔记");
      insertTask(editor, "selection", deps.notice);
    },
  },
  // `:239` / `:244`
  {
    id: "channel-next",
    name: "更好的仓库：频道 · 下一个频道",
    run: (deps) => cycleChannel(deps, 1),
  },
  {
    id: "channel-prev",
    name: "更好的仓库：频道 · 上一个频道",
    run: (deps) => cycleChannel(deps, -1),
  },
  // `:273`
  {
    id: "outline-backfill-entries",
    name: "更好的仓库：补录大纲条目（按真实写作日，先预览）",
    run: (deps) => backfillOutlineEntries(deps),
  },
  // `:288`：导出的"批次写入撤销"只依赖 app（改的是笔记里的导出字段）
  {
    id: "undo-last-export-batch",
    name: "更好的仓库：撤销上次导出批次写入（写进笔记的那个字段）",
    run: async (deps) => {
      const host = deps.host as { app?: unknown };
      await undoLastExportBatch(host.app as never);
    },
  },
  // `:304`：捕获箱新建（今日）—— 目录按需创建、同日重名顺延，全在搬入件里
  {
    id: "create-capture-note",
    name: "更好的仓库：新建收件箱文档（今日）",
    run: async (deps) => {
      await createInCaptureBox(deps.host as never);
    },
  },
  // `:370`：选中文本 → 存进高级搜索的「待查片段」
  {
    id: "add-selection-to-saved-phrase",
    name: "更好的仓库：把选中的文本加入待查片段（找重复片段）",
    needsEditor: true,
    run: async (deps, editor) => {
      const sel = editor?.getSelection?.() ?? "";
      if (!sel.trim()) return deps.notice("更好的仓库：请先在编辑器里选中一段文本");
      const host = deps.host as { addSavedPhrase?: (t: string, o?: { sourcePath?: string }) => Promise<{ ok: boolean; reason?: string; truncated?: boolean }> };
      const path = activePath(deps.host);
      const r = await host.addSavedPhrase?.(sel, path ? { sourcePath: path } : {});
      if (!r) return deps.notice("更好的仓库：待查片段不可用（装配未接）");
      if (!r.ok) return deps.notice(`更好的仓库：${r.reason ?? "保存失败"}`);
      deps.notice(r.truncated ? "已加入待查片段（超长部分已截断）" : "已加入待查片段");
    },
  },
  // `:404`：一键开 / 关编辑器内重复片段高亮。默认关（避免全库铺底色），但开关藏设置页时用户找不到，
  // 所以给一条命令；显式选择后写 `docDupHighlightMigrated`，日后升级不再自动改回来。
  {
    id: "toggle-doc-dup-highlight",
    name: "更好的仓库：开 / 关 编辑器内重复片段高亮",
    run: async (deps) => {
      const host = deps.host as {
        settings: { docDupHighlight?: boolean; docDupHighlightMigrated?: boolean };
        saveSettings?: () => Promise<void>;
        docDup?: { scheduleActive?: () => void; clearAll?: () => void };
      };
      const on = !host.settings.docDupHighlight;
      host.settings.docDupHighlight = on;
      host.settings.docDupHighlightMigrated = true;
      await host.saveSettings?.();
      if (on) host.docDup?.scheduleActive?.();
      else host.docDup?.clearAll?.();
      deps.notice(on ? "已开启：编辑器内重复片段高亮" : "已关闭：编辑器内重复片段高亮");
    },
  },
  // `:426` / `:431` / `:436`：阅读进度三条（标记 / 跳回 / 校准），全走搬入件
  {
    id: "mark-reading-progress",
    name: "更好的仓库：标记阅读进度（插入阅读到）",
    run: (deps) => markReadingProgress(deps.host as never),
  },
  {
    id: "jump-to-last-read",
    name: "更好的仓库：跳到上次阅读位置",
    run: (deps) => jumpToLastRead(deps.host as never),
  },
  {
    id: "reconcile-reading-progress",
    name: "更好的仓库：校准阅读进度（按标记实际位置重算）",
    run: (deps) => reconcileReadingProgress(deps.host as never),
  },
  // `:472`：刷新变动数据（存储层还在自己算，不依赖未搬的 changeSource）
  {
    id: "refresh-changelog",
    name: "更好的仓库：刷新变动数据",
    run: (deps) => {
      const host = deps.host as { store?: { refresh?: () => void } };
      host.store?.refresh?.();
      deps.notice("仓库仪表盘 已刷新");
    },
  },
];

/** 注册全部动作命令；EditorCallback 与普通 callback 分开走（前者没活动编辑器时 Obsidian 自己不列） */
export function registerChangelogActionCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_ACTION_COMMANDS) {
    if (spec.needsEditor) {
      register({
        id: spec.id,
        name: spec.name,
        editorCallback: (editor) => void spec.run(deps, editor as EditorLike),
      });
    } else {
      register({
        id: spec.id,
        name: spec.name,
        callback: () => void spec.run(deps),
      });
    }
    count += 1;
  }
  return count;
}
