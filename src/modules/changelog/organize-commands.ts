// 01（更好的仓库）的**编号 / 整理台 + 大纲领域**批（M3-81）。
//
// 两组共 10 条，旧实现分别在 `register.ts:715-853`（编号与整理台 6 条）与 `:984-1024`（领域 4 条）。
// 与前几批的差别只有一条，但很关键：
//
// **旧命令层那道「roots 为空就拒绝」的门槛没有搬。**
// 旧 `assign-numbering-cascade` / `new-numbered-note-here` / `new-numbered-folder-here` 一上来就读
// `settings.autoOrganize.numbering.roots`，空则 `Notice("尚未配置编号根，请先在「设置 → 整理与编号」里添加。")`；
// `organize-current-file` 同样。但同一批 core 的 `resolveNumberingRoot(app, path, config)` 写的是
// 「显式配置优先；否则自动发现（任何以数字开头的祖先文件夹即根，无需手动配置）」，
// `planSingleNumbering` / `planCascadeNumbering` / `createNumberedChild` 三处全走它。
// 也就是说：**门槛是设置页时代的产物**，core 早已不需要它。
//
// 合一里没有「设置 → 整理与编号」这一页，照抄门槛 = 四条命令点了永远弹「请先去设置里配」→ 假命令。
// 所以这里只保留"没有可用的编号根"时 core 自己给的理由（`res.reason`），把拒绝权交给 core。
// 这是**消除口径打架**，不是新增能力：core 有根就能做，没根就由 core 说清为什么不能做。
//
// 其余纪律同前：UI 件一律命令体内动态 import；文案照抄 legacy；`suppressRenameRenumber`
// 是整理期间"重命名不要再触发编号"的闸门，旧代码用 try/finally 包裹，这里一模一样。

import { TFile } from "obsidian";
import type { App } from "obsidian";
import type VaultChangelog from "./ports/01/main.ts";
import type { ChangelogActionDeps } from "./actions.ts";
import type { RegisterCommandFn } from "./commands.ts";

interface OrganizeHost {
  app: unknown;
  settings: { storageDir?: string };
  store?: { refresh(): void };
  suppressRenameRenumber?: boolean;
  lastOrganizeRecord?: unknown;
}

const asHost = (deps: ChangelogActionDeps): OrganizeHost => deps.host as OrganizeHost;
const asApp = (deps: ChangelogActionDeps): App => asHost(deps).app as App;
const asPlugin = (deps: ChangelogActionDeps): VaultChangelog => deps.host as unknown as VaultChangelog;

/** 整理写完后刷新仓库变动缓存（旧 `plugin.store.refresh()`，空实现也要调，视图靠它重算） */
function refreshStore(deps: ChangelogActionDeps): void {
  asHost(deps).store?.refresh();
}

export interface ChangelogOrganizeCommandSpec {
  id: string;
  name: string;
  /** 旧代码是 `editorCallback` 的（本批只有「插入大纲领域」一条） */
  needsEditor?: boolean;
  run(deps: ChangelogActionDeps, editor?: unknown): void | Promise<void>;
}

export const CHANGELOG_ORGANIZE_COMMANDS: ChangelogOrganizeCommandSpec[] = [
  // ── 编号：级联补齐 / 新建编号子项（`register.ts:715-788`） ──────────────────
  {
    id: "assign-numbering-cascade",
    name: "更好的仓库：分配编号（级联补齐父目录）",
    run: async (deps) => {
      const file = asApp(deps).workspace.getActiveFile();
      if (!file) return deps.notice("请先打开一个笔记。");
      const cfg = asPlugin(deps).settings.autoOrganize.numbering;
      const { assignNumberingCascade, confirmCascadeSteps } = await import(
        "./ports/01/commands/auto-organize.ts"
      );
      const res = await assignNumberingCascade(asPlugin(deps), file.path, cfg, (s) =>
        confirmCascadeSteps(asPlugin(deps), s),
      );
      if (!res.ok) return deps.notice(res.reason ?? "已取消。");
      deps.notice(`已分配编号：${res.path}`);
    },
  },
  {
    id: "new-numbered-note-here",
    name: "更好的仓库：在此新建编号笔记",
    run: async (deps) => {
      const file = asApp(deps).workspace.getActiveFile();
      if (!file || !file.parent) return deps.notice("请先打开一个笔记以定位父文件夹。");
      const cfg = asPlugin(deps).settings.autoOrganize.numbering;
      const { createNumberedChild, confirmCascadeSteps } = await import(
        "./ports/01/commands/auto-organize.ts"
      );
      const { promptNewNumbered } = await import("./ports/01/ui/new-numbered-modal.ts");
      const title = await promptNewNumbered(asApp(deps), {
        title: "新建编号笔记",
        placeholder: "输入标题（不要填编号）",
      });
      if (title === null) return;
      const res = await createNumberedChild(
        asPlugin(deps),
        file.parent.path,
        cfg,
        true,
        title,
        (s) => confirmCascadeSteps(asPlugin(deps), s),
      );
      if (!res.ok) return deps.notice(res.reason ?? "已取消。");
      deps.notice(`已新建编号笔记：${res.path}`);
    },
  },
  {
    id: "new-numbered-folder-here",
    name: "更好的仓库：在此新建编号文件夹",
    run: async (deps) => {
      const file = asApp(deps).workspace.getActiveFile();
      if (!file || !file.parent) return deps.notice("请先打开一个笔记以定位父文件夹。");
      const cfg = asPlugin(deps).settings.autoOrganize.numbering;
      const { createNumberedChild, confirmCascadeSteps } = await import(
        "./ports/01/commands/auto-organize.ts"
      );
      const { promptNewNumbered } = await import("./ports/01/ui/new-numbered-modal.ts");
      const title = await promptNewNumbered(asApp(deps), {
        title: "新建编号文件夹",
        placeholder: "输入标题（不要填编号）",
      });
      if (title === null) return;
      const res = await createNumberedChild(
        asPlugin(deps),
        file.parent.path,
        cfg,
        false,
        title,
        (s) => confirmCascadeSteps(asPlugin(deps), s),
      );
      if (!res.ok) return deps.notice(res.reason ?? "已取消。");
      deps.notice(`已新建编号文件夹：${res.path}`);
    },
  },

  // ── 整理台 / 当前笔记编号 / 撤销整理（`register.ts:792-853`） ────────────────
  {
    id: "open-organize",
    name: "更好的仓库：打开整理台（自动分类 / 顺位编号）",
    run: async (deps) => {
      const { AutoOrganizeModal } = await import("./ports/01/ui/auto-organize-modal.ts");
      new AutoOrganizeModal(asPlugin(deps)).open();
    },
  },
  {
    id: "organize-current-file",
    name: "更好的仓库：为当前笔记分配编号",
    run: async (deps) => {
      const app = asApp(deps);
      const plugin = asPlugin(deps);
      const file = app.workspace.getActiveFile();
      if (!(file instanceof TFile)) return deps.notice("请先打开一篇笔记。");
      const cfg = plugin.settings.autoOrganize;
      const { planSingleNumbering } = await import("./ports/01/commands/auto-organize.ts");
      const res = planSingleNumbering(app, file, cfg.numbering);
      if (!res.ok) return deps.notice(res.reason);
      const { confirmAction } = await import("./ports/01/ui/confirm.ts");
      const ok = await confirmAction(
        app,
        `即将把\n${res.from}\n重命名为\n${res.to}\n（编号 ${res.seq.join(".")}）\n\n只改名、不改动内容，已编号的文件不受影响。`,
        { title: "分配编号", confirmText: "重命名", cancelText: "取消" },
      );
      if (!ok) return;
      plugin.suppressRenameRenumber = true;
      try {
        await app.fileManager.renameFile(file, res.to);
        deps.notice(`已分配编号 ${res.seq.join(".")}`);
        refreshStore(deps);
      } catch (e) {
        deps.notice("分配失败：" + (e instanceof Error ? e.message : String(e)));
      } finally {
        plugin.suppressRenameRenumber = false;
      }
    },
  },
  {
    id: "organize-undo",
    name: "更好的仓库：撤销上次整理",
    run: async (deps) => {
      const plugin = asPlugin(deps);
      const rec = plugin.lastOrganizeRecord;
      if (!rec) return deps.notice("没有可撤销的整理记录。");
      const { confirmAction } = await import("./ports/01/ui/confirm.ts");
      const ok = await confirmAction(
        asApp(deps),
        `确定撤销「${rec.label}」？\n将把 ${rec.applied.length} 项还原到整理前的路径。\n（此次新建的空目录会保留，需手动删除）`,
        { title: "撤销整理", confirmText: "撤销", cancelText: "取消" },
      );
      if (!ok) return;
      plugin.suppressRenameRenumber = true;
      try {
        const { undoOrganize } = await import("./ports/01/commands/auto-organize.ts");
        const n = await undoOrganize(asApp(deps), rec);
        plugin.lastOrganizeRecord = null;
        deps.notice(`↩ 已撤销「${rec.label}」，还原 ${n} 项。`);
        refreshStore(deps);
      } catch (e) {
        deps.notice("撤销失败：" + (e instanceof Error ? e.message : String(e)));
      } finally {
        plugin.suppressRenameRenumber = false;
      }
    },
  },

  // ── 大纲领域（`register.ts:983-1024`） ──────────────────────────────────────
  {
    id: "insert-outline-domain",
    name: "更好的仓库：插入大纲领域（先搜已有，再决定新建）",
    needsEditor: true,
    run: async (deps, editor) => {
      const file = asApp(deps).workspace.getActiveFile();
      // 旧写法 `(view as MarkdownView)?.file`：editorCallback 下活动文件就是那个 view 的 file
      if (!editor || !file) return deps.notice("请先打开一个 Markdown 笔记");
      const { DomainInsertModal } = await import("./ports/01/ui/domain-insert-modal.ts");
      new DomainInsertModal(asApp(deps), asPlugin(deps), file, editor as never).open();
    },
  },
  {
    id: "undo-last-outline-domain-insert",
    name: "更好的仓库：撤销上次插入大纲领域",
    run: async (deps) => {
      const { undoLastDomainInsert } = await import("./ports/01/core/domain-insert-undo.ts");
      const r = await undoLastDomainInsert(asApp(deps), asPlugin(deps).settings.storageDir ?? "");
      deps.notice(r.message, 6000);
    },
  },
  {
    id: "open-domain-summary",
    name: "更好的仓库：大纲领域汇总（按领域看条目）",
    run: async (deps) => {
      const { DomainSummaryModal } = await import("./ports/01/ui/domain-summary-modal.ts");
      new DomainSummaryModal(asApp(deps), asPlugin(deps)).open();
    },
  },
  {
    id: "domain-variants",
    name: "更好的仓库：领域变体体检（只写词表别名，正文不动）",
    run: async (deps) => {
      const { DomainVariantsModal } = await import("./ports/01/ui/domain-variants-modal.ts");
      new DomainVariantsModal(asApp(deps), asPlugin(deps)).open();
    },
  },
];

/** 注册编号/整理 + 大纲领域命令。返回实际注册条数（单测/冒烟据此对账） */
export function registerChangelogOrganizeCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_ORGANIZE_COMMANDS) {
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
