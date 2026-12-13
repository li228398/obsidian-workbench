// 01（更好的仓库）的**体检 / 格式 / 重构**批（M3-80 起）。
//
// 这批的共同点：命令体是"开一个自带预览与确认的模态"或"跑一条自带审计的写事务"，
// 真正的闸门（扫描 → 预览 → 二次确认 → 备份 → 整批撤销）全在搬入件内部。
// 此前接不了的原因不是命令表，而是四组依赖今天才搬进 `ports/01/`：
//   · 体检：`core/frontmatter-repair.ts` + `ui/frontmatter-repair-modal.ts`、
//           `ui/note-health-modal.ts`
//   · 格式：`core/format-normalize.ts` + `core/normalize-transaction.ts` + `ui/format-normalize-modal.ts`
//   · 重构分流：`commands/note-refactor-route.ts`(47KB) + `core/refactor-routing.ts`(35KB)
//              + `core/refactor-transaction.ts` + `ui/file-path-input.ts`
//   · 阅读状态：`ui/batch-reading-status-modal.ts`
//
// 纪律同前两批：前置缺失时显式 notice；UI 件一律命令体内动态 import；文案照抄 legacy。

import type { App } from "obsidian";
import type VaultChangelog from "./ports/01/main.ts";
import type { ChangelogActionDeps } from "./actions.ts";
import type { RegisterCommandFn } from "./commands.ts";

interface CurationHost {
  app: unknown;
  settings: { storageDir?: string };
  events?: unknown;
  refactorUndoStack?: unknown[];
}

const asHost = (deps: ChangelogActionDeps): CurationHost => deps.host as CurationHost;
const asApp = (deps: ChangelogActionDeps): App => asHost(deps).app as App;
const asPlugin = (deps: ChangelogActionDeps): VaultChangelog => deps.host as unknown as VaultChangelog;

/** 当前活动 Markdown 文件（`editorCallback` 触发时一定有活动文件，等价旧 `view.file`） */
function activeMarkdown(deps: ChangelogActionDeps): { path: string } | null {
  const file = asApp(deps).workspace.getActiveFile?.() ?? null;
  if (!file) return null;
  const path = String((file as unknown as { path?: string }).path ?? "");
  if (!path.toLowerCase().endsWith(".md")) return null;
  return { path };
}

export interface ChangelogCurationCommandSpec {
  id: string;
  name: string;
  /** 是否走编辑器通道（旧代码里这几条是 `editorCallback`） */
  needsEditor?: boolean;
  run(deps: ChangelogActionDeps, editor?: unknown): void | Promise<void>;
}

export const CHANGELOG_CURATION_COMMANDS: ChangelogCurationCommandSpec[] = [
  // `register.ts:320` Frontmatter 体检
  {
    id: "repair-frontmatter",
    name: "更好的仓库：体检并修复 Frontmatter（本地化日期 / 空 {} 根节点）",
    run: async (deps) => {
      const { FrontmatterRepairModal } = await import("./ports/01/ui/frontmatter-repair-modal.ts");
      new FrontmatterRepairModal(asApp(deps), asPlugin(deps)).open();
    },
  },
  // `register.ts:326` 笔记体检（元数据 + 文本格式，一键/逐条）
  {
    id: "note-health",
    name: "更好的仓库：笔记体检（格式校正 + 元数据修复，可一键/逐条）",
    run: async (deps) => {
      const { NoteHealthModal } = await import("./ports/01/ui/note-health-modal.ts");
      new NoteHealthModal(asApp(deps), asPlugin(deps)).open();
    },
  },
  // `register.ts:506` 批量切换阅读状态
  {
    id: "batch-switch-reading-status",
    name: "更好的仓库：批量切换阅读状态",
    run: async (deps) => {
      const { BatchReadingStatusModal } = await import("./ports/01/ui/batch-reading-status-modal.ts");
      new BatchReadingStatusModal(asPlugin(deps)).open();
    },
  },
  // `register.ts:1007` 格式归一（先预览再批量改）
  {
    id: "format-normalize",
    name: "更好的仓库：格式归一（先预览再批量改）",
    run: async (deps) => {
      const { FormatNormalizeModal } = await import("./ports/01/ui/format-normalize-modal.ts");
      new FormatNormalizeModal(asApp(deps), asPlugin(deps)).open();
    },
  },
  // `register.ts:1012` 撤销格式归一（整批还原）
  {
    id: "undo-last-format-normalize",
    name: "更好的仓库：撤销上次格式归一（整批还原）",
    run: async (deps) => {
      const host = asHost(deps);
      const { undoLastNormalizeBatch } = await import("./ports/01/core/normalize-transaction.ts");
      const r = await undoLastNormalizeBatch(
        asApp(deps),
        host.events as never,
        host.settings.storageDir ?? "",
      );
      deps.notice(r.message, 8000);
    },
  },
  // `register.ts:928` 手动唤起补全（移动端唯一补全入口）
  {
    id: "completion-manual",
    name: "更好的仓库：手动唤起补全",
    needsEditor: true,
    run: async (deps, editor) => {
      if (!editor) return deps.notice("请先打开一篇笔记");
      const { CompletionManualModal } = await import("./ports/01/ui/completion-suggest.ts");
      const modal = new CompletionManualModal(asApp(deps), editor as never, asPlugin(deps));
      // 旧写法：先 `load()` 建候选池再 open，顺序不能反（open 时列表就得有内容）
      void modal
        .load()
        .catch(() => undefined)
        .then(() => modal.open());
    },
  },
  // `register.ts:943` 笔记重构 · 大纲选择
  {
    id: "refactor-outline-view",
    name: "更好的仓库：笔记重构 · 大纲选择",
    needsEditor: true,
    run: async (deps) => {
      const file = activeMarkdown(deps);
      if (!file) return deps.notice("请先打开一个笔记");
      const { NoteRefactorOutlineModal } = await import(
        "./ports/01/commands/note-refactor-outline-modal.ts"
      );
      new NoteRefactorOutlineModal(asPlugin(deps), asApp(deps).workspace.getActiveFile() as never).open();
    },
  },
  // `register.ts:305` 新建收件箱文档（指定标题）
  {
    id: "create-capture-note-titled",
    name: "更好的仓库：新建收件箱文档（指定标题）",
    run: async (deps) => {
      const { CaptureTitleModal, createInCaptureBox } = await import("./ports/01/capture-inbox.ts");
      new CaptureTitleModal(
        asApp(deps),
        "生成形如 260926-会议纪要.md 的文件名",
        (title: string) => {
          void createInCaptureBox(asPlugin(deps), { title } as never);
        },
      ).open();
    },
  },
  // `register.ts:957` 摘录自动分流（当前文档）
  {
    id: "refactor-route-split",
    name: "更好的仓库：摘录自动分流（当前文档）",
    needsEditor: true,
    run: async (deps) => {
      const { runRouteFromActiveFile } = await import("./ports/01/commands/note-refactor-route.ts");
      void runRouteFromActiveFile(asPlugin(deps));
    },
  },
  // `register.ts:965` 二级细分
  {
    id: "refactor-route-subsplit",
    name: "更好的仓库：就当前文件做二级分流（子主题）",
    needsEditor: true,
    run: async (deps) => {
      const { runSubSplitFromActiveFile } = await import("./ports/01/commands/note-refactor-route.ts");
      void runSubSplitFromActiveFile(asPlugin(deps));
    },
  },
  // `register.ts:973` 撤销上次摘录分流
  {
    id: "refactor-route-undo",
    name: "更好的仓库：撤销上次摘录分流",
    run: async (deps) => {
      const { undoLastRoute } = await import("./ports/01/commands/note-refactor-route.ts");
      void undoLastRoute(asPlugin(deps));
    },
  },
];

/** 注册全部体检/格式/重构类命令。返回实际注册条数（单测/冒烟据此对账） */
export function registerChangelogCurationCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_CURATION_COMMANDS) {
    register({
      id: spec.id,
      name: spec.name,
      ...(spec.needsEditor
        ? { editorCallback: (editor: unknown) => spec.run(deps, editor) }
        : { callback: () => spec.run(deps) }),
    });
    count += 1;
  }
  return count;
}
