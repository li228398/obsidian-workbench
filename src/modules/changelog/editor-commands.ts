// 01（更好的仓库）的**编辑器侧**命令批（M3-82）。
//
// 这批的来源不是 `commands/register.ts`，而是旧主类 `main.ts:1042-1208` 里直接 `addCommand` 的那 21 条。
// 它们此前从未进过账（旧口径「register.ts 88 + 内联 6 = 94」漏了 main.ts 的 24 条，真实总数是 112）。
// 本批先接其中最轻、依赖已经全在仓里的 4 条：
//
//   `toggle-doc-underline` / `toggle-doc-strikethrough`
//     —— 方法体各 3 行（`editor.getSelection()` → `toggleUnderlineText` / `toggleStrikethroughText` → `replaceSelection`）。
//        工具函数早在 `ports/01/core/underline.ts`，不需要搬任何东西。
//   `delete-strikethrough-content`
//     —— 逻辑全在旧主类 `main.ts:2575`：读全文 → `extractStrikethroughs` 统计 → `StrikeDeleteModal` 二次确认 →
//        从后往前逐段删（避免多段删除时下标错位）。本批搬入 `ui/strike-delete-modal.ts`（1.4KB）。
//   `new-numbered-note-current`
//     —— `createNumberedNoteAtCurrent(plugin)` 已在 `ports/01/commands/auto-organize.ts:1174`（M3-81 搬入）。
//
// 纪律同前：文案照抄 legacy；UI 件命令体内动态 import；不在命令体里造旧主类没有的判断。
//
// 尚未接的 17 条（依赖如实写在这里，避免下次重新量）：
//   `diagnose-view-switcher` / `copy-diagnostics-bundle` / `view-usage-frequency` —— 依赖诊断与使用日志运行时
//   `open-today-panel` —— 依赖 `TodayModal` 壳（`ui/today-panel.ts` 已在，壳未搬）
//   `block-ops-current` / `block-edit-current` —— 依赖 `openBlockMenuAtCursor` / `openBlockEditAtCursor`
//   `clean-anomalous-tags` / `clean-anomalous-props` —— 依赖 `TagCleanModal`
//   `jump-to-next-change` / `jump-to-prev-change` / `change-ruler-*`(6) —— 依赖 `changeRuler` 变更总览条运行时

import type { App } from "obsidian";
import type VaultChangelog from "./ports/01/main.ts";
import type { ChangelogActionDeps } from "./actions.ts";
import type { RegisterCommandFn } from "./commands.ts";

interface EditorHost {
  app: unknown;
}

const asApp = (deps: ChangelogActionDeps): App => (deps.host as EditorHost).app as App;
const asPlugin = (deps: ChangelogActionDeps): VaultChangelog => deps.host as unknown as VaultChangelog;

export interface ChangelogEditorCommandSpec {
  id: string;
  name: string;
  run(deps: ChangelogActionDeps, editor: unknown): void | Promise<void>;
}

/** 旧主类用的最小编辑器面（`getSelection` / `replaceSelection`），不引入 CodeMirror 类型 */
interface EditorLike {
  getSelection(): string;
  replaceSelection(text: string): void;
}

export const CHANGELOG_EDITOR_COMMANDS: ChangelogEditorCommandSpec[] = [
  // `main.ts:1057` 给选中内容加 / 去 文档划线
  {
    id: "toggle-doc-underline",
    name: "更好的仓库：给选中内容加 / 去 文档划线",
    run: async (deps, editor) => {
      const sel = (editor as EditorLike | undefined)?.getSelection?.() ?? "";
      if (!sel || !sel.trim()) return;
      const { toggleUnderlineText } = await import("./ports/01/core/underline.ts");
      (editor as EditorLike).replaceSelection(toggleUnderlineText(sel));
    },
  },
  // `main.ts:1064` 给选中内容加 / 去 文档删除线
  {
    id: "toggle-doc-strikethrough",
    name: "更好的仓库：给选中内容加 / 去 文档删除线",
    run: async (deps, editor) => {
      const sel = (editor as EditorLike | undefined)?.getSelection?.() ?? "";
      if (!sel || !sel.trim()) return;
      const { toggleStrikethroughText } = await import("./ports/01/core/underline.ts");
      (editor as EditorLike).replaceSelection(toggleStrikethroughText(sel));
    },
  },
  // `main.ts:1070` 删除当前文档内被删除线标记的内容（需二次确认）
  {
    id: "delete-strikethrough-content",
    name: "更好的仓库：删除当前文档内被删除线标记的内容",
    run: async (deps) => {
      const app = asApp(deps);
      const file = app.workspace.getActiveFile();
      if (!file) return;
      const content = await app.vault.read(file as never);
      const { extractStrikethroughs, underlineCharCount } = await import("./ports/01/core/underline.ts");
      const marks = extractStrikethroughs(content);
      if (!marks.length) return deps.notice("当前文档没有删除线标记");
      const chars = marks.reduce((s, m) => s + underlineCharCount(m.text), 0);
      const { StrikeDeleteModal } = await import("./ports/01/ui/strike-delete-modal.ts");
      new StrikeDeleteModal(app, marks.length, chars, async () => {
        let result = content;
        // 从后往前删：高下标先处理，不影响低下标的位置（旧 `main.ts:2588` 同序）
        for (const m of [...marks].sort((a, b) => b.from - a.from)) {
          const inner = result
            .slice(m.from, m.to)
            .replace(/^~~/, "")
            .replace(/~~$/, "");
          result = result.slice(0, m.from) + inner + result.slice(m.to);
        }
        await app.vault.modify(file as never, result);
        deps.notice(`已删除 ${marks.length} 处删除线内容`);
      }).open();
    },
  },
  // `main.ts:1201` 在当前位置新建编号笔记（向上追溯最近已编号祖先 + 创建前预览确认）
  {
    id: "new-numbered-note-current",
    name: "更好的仓库：在当前位置新建编号笔记（向上追溯）",
    run: async (deps) => {
      const { createNumberedNoteAtCurrent } = await import("./ports/01/commands/auto-organize.ts");
      await createNumberedNoteAtCurrent(asPlugin(deps));
    },
  },
  // 笔记重构（按当前位置）：拆分 / 移动 / 合并选择模态。
  // 旧实现是 `note-refactor.ts:registerNoteRefactorCommands` 直 addCommand，合一后**无人调用**，
  // 命令从未注册 —— 2026-12-15 用户报障「笔记重构的选择模态打不开」即此因。
  // 命令 id 与旧逐字一致（保用户热键）；入口逻辑照抄旧 editorCallback（note-refactor.ts:838-847）。
  // ⚠ 勿再调用 registerNoteRefactorCommands，本条是唯一注册入口（重复注册 id 冲突）。
  {
    id: "split-merge-note",
    name: "更好的仓库：笔记重构（按当前位置）",
    run: async (deps, editor) => {
      const app = asApp(deps);
      const file = app.workspace.getActiveFile();
      if (!file) {
        deps.notice("请先打开一个笔记");
        return;
      }
      const ed = editor as { getCursor?: () => { line: number }; getValue?: () => string } | undefined;
      const cursorLine = ed?.getCursor?.().line ?? 0;
      const content = ed?.getValue?.() ?? (await app.vault.read(file as never));
      const { NoteRefactorModal } = await import("./ports/01/commands/note-refactor.ts");
      new NoteRefactorModal(asPlugin(deps), { file: file as never, content, cursorLine } as never).open();
    },
  },
];

/** 注册编辑器侧命令。返回实际注册条数（单测/冒烟据此对账） */
export function registerChangelogEditorCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_EDITOR_COMMANDS) {
    register({
      id: spec.id,
      name: spec.name,
      editorCallback: (editor: unknown) => spec.run(deps, editor),
    });
    count += 1;
  }
  return count;
}
