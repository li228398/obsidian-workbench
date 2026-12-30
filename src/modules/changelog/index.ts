// 仓库变动模块 · 模块壳（M1-1 / M3 起逐个接 01 的搬迁件）
// 业务代码逐字节复制进 ports/01/，这里只做三件事：造假插件、注册视图、记账。
// "假插件"本身抽在 host.ts —— 它会长（每搬一个视图就可能多两三个字段），别把模块壳撑成杂物间。

import { LinterModal } from "./ports/01/ui/linter-modal.ts";
import { HistoryPanelManager } from "./ports/01/ui/history-panel.ts";
import { undoLint } from "./ports/01/commands/linter.ts";
import { Notice, type WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { UnderlineView } from "./ports/01/views/underline-view.ts";
import { SyncRefsView } from "./ports/01/views/sync-refs-view.ts";
import { ChannelView, CHANNEL_VIEW_TYPE } from "./ports/01/views/channel-view.ts";
import { TaskCenterView } from "./ports/01/views/task-center-view.ts";
import { ReadingCalendarView } from "./ports/01/views/reading-calendar-view.ts";
import { ReadingProfileView } from "./ports/01/views/reading-profile-view.ts";
import { HomeView } from "./ports/01/views/home/home-view.ts";
import { AnnualBookView, ANNUAL_BOOK_VIEW_TYPE } from "./ports/01/views/annual-book-view.ts";
import { BookshelfView } from "./ports/01/views/bookshelf-view.ts";
import { TagTreeView } from "./ports/01/views/tag-tree-view.ts";
import { PropertyTreeView } from "./ports/01/views/property-tree-view.ts";
import { IncompleteNotesView } from "./ports/01/views/incomplete-notes-view.ts";
import { ChangelogPanelView } from "./ports/01/views/changelog-panel-view.ts";
import { KnowledgeMapView } from "./ports/01/views/knowledge-map-view.ts";
import { ChangelogExplorerView } from "./ports/01/views/changelog-explorer-view.ts";
import { CalendarView } from "./ports/01/views/calendar-view.ts";
import { OutlineByDateView } from "./ports/01/views/outline-by-date-view.ts";
import { AiSearchView } from "./ports/01/views/ai-search-view.ts";
import { DocDupView } from "./ports/01/views/doc-dup-view.ts";
import { CardWorkspaceView } from "./ports/01/views/card-workspace-view.ts";
import { StagingView } from "./ports/01/views/staging-view.ts";
import { CaptureInboxView } from "./ports/01/views/capture-inbox-view.ts";
import { ChangelogDashboardView } from "./ports/01/views/changelog-dashboard-view.ts";
import { ContinuousScrollView, CONTINUOUS_SCROLL_VIEW_TYPE } from "./continuous-scroll-view.ts";
import ChronicleView, { CHRONICLE_VIEW_TYPE } from "./chronicle-view.ts";
import SearchConsoleView, { SEARCH_CONSOLE_VIEW_TYPE } from "./search-console-view.ts";
import { createLegacyChangelogHost } from "./host.ts";
import type { LegacyChangelogHost } from "./host.ts";
import { applyUnderlineStyle } from "./host/underline.ts";
import { docDupExtension } from "./ports/01/ui/doc-dup-decor.ts";
import type { DocDupManager } from "./ports/01/ui/doc-dup-decor.ts";
import { fragmentBadgeExtension, notifyFragBadge } from "./ports/01/ui/fragment-badge.ts";
import type { FragmentIndexManager } from "./ports/01/ui/fragment-index.ts";
import { crossDocExtension, getCrossDoc } from "./ports/01/ui/cross-doc.ts";
import {
  blockRefInlineExtension,
  getBlockRefRuntime,
  notifyBlockRefRedraw,
  refreshBlockRefFiles,
  registerBlockRefReading,
  scheduleBlockRefRefresh,
} from "./ports/01/ui/block-ref-inline.ts";
import { registerReadingDiff } from "./reading-diff.ts";
import type { ChangelogServices } from "./public.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import type { AutoOrganizeSettings } from "./ports/01/settings.ts";
import { DEFAULT_NUMBERING_CONFIG } from "./ports/01/core/auto-number.ts";
import { registerChangelogViewCommands } from "./commands.ts";
import { registerChangelogActionCommands } from "./actions.ts";
import { registerChangelogBackendCommands } from "./backend-commands.ts";
import { registerChangelogModalCommands } from "./modal-commands.ts";
import { registerChangelogCurationCommands } from "./curation-commands.ts";
import { registerChangelogOrganizeCommands } from "./organize-commands.ts";
import { registerChangelogEditorCommands } from "./editor-commands.ts";
import {
  BLOCK_OPS_FOCUS_SETTING_KEYS,
  CHANGELOG_BLOCK_COMMANDS,
  applyBlockOpsFocus,
  clearBlockOpsFocus,
  registerChangelogBlockCommands,
} from "./block-commands.ts";
import {
  CHANGELOG_MISC_COMMANDS,
  registerChangelogMiscCommands,
} from "./misc-commands.ts";
import {
  CHANGELOG_DIAGNOSTIC_COMMANDS,
  registerChangelogDiagnosticCommands,
} from "./diagnostic-commands.ts";

let disposers: Array<() => void> = [];
/** M3-90：宿主引用（设置页改「大纲收录」四项时要把新值写回，运行时读的是同一份字段） */
let legacyHost: LegacyChangelogHost | null = null;
/** 供装配根的原生文件菜单复用编号创建（新建编号笔记 / 文件夹） */
export function getLegacyChangelogHost(): LegacyChangelogHost | null {
  return legacyHost;
}
/** 设置区里属于「大纲收录」的键：它们不是 getter 投影（旧件会临时改写 enabled），改完直接写回字段 */
const OUTLINE_CAPTURE_SETTING_KEYS = new Set([
  "outline-capture-enabled",
  "outline-capture-max-level",
  "outline-capture-paste-mode",
  "outline-capture-rename-merge-sec",
]);
/** M3-89：文件浏览器增强的控制器（设置页改开关要能立刻启停，不能只靠重载） */
let explorerCtl: ExplorerController | null = null;
/** 设置区里属于「文件浏览器增强」的键（改任一键都让控制器重判一次） */
const EXPLORER_SETTING_KEYS = new Set([
  "explorer-enhance",
  "word-count-format",
  "explorer-all-read-highlight",
  "explorer-incomplete-mark",
  "explorer-incomplete-badge",
  "usage-track",
  "explorer-usage-trace",
  "explorer-auto-expand",
]);

import { CHANGELOG_SETTINGS_SECTION, bindSettingsProjection, refreshPropertyPolicy } from "./settings-section.ts";
import { installExplorer, type ExplorerController } from "./host/explorer.ts";
import {
  CHANGELOG_CHANGE_RULER_COMMANDS,
  registerChangelogChangeRulerCommands,
} from "./change-ruler-commands.ts";
import { changeRulerExtension } from "./host.ts";



export function createChangelogModule(services: ChangelogServices): WorkbenchModule {
  return {
    id: "changelog",
    label: MODULE_LABEL.changelog,
    order: MODULE_ORDER.changelog,
    /** M3-83：01 的设置区（只放编号与整理的关键项，见 CHANGELOG_SETTINGS_SECTION 注释） */
    settingsSection(): SettingsSection {
      return CHANGELOG_SETTINGS_SECTION;
    },
    /**
     * M3-89：文件浏览器增强这八项改完要**立刻**生效（旧插件是改完直接 `applyExplorerEnhance()`）。
     * 其余设置键（编号根等）是"读时现算"的 getter，不需要回调，这里忽略即可。
     */
    onSettingsChanged(key: string, value: unknown): void {
      // 2026-12-27：属性治理名单改了要立刻刷新运行期策略，并重绘已打开的属性浏览器
      if (key === "managed-properties" || key === "written-properties") {
        refreshPropertyPolicy();
        try {
          for (const leaf of services.appPort.workspace.getLeavesOfType("vault-changelog-property-tree")) {
            const v = leaf.view as { refresh?: () => void; scheduleRender?: () => void; render?: () => void };
            if (typeof v.refresh === "function") v.refresh();
            else if (typeof v.scheduleRender === "function") v.scheduleRender();
            else v.render?.();
          }
        } catch {
          // 视图未打开或正在卸载时忽略；下次打开会按新名单重建索引
        }
      }
      if (BLOCK_OPS_FOCUS_SETTING_KEYS.has(key) && legacyHost) {
        applyBlockOpsFocus(legacyHost);
      }
      if (OUTLINE_CAPTURE_SETTING_KEYS.has(key)) {
        const s = legacyHost?.settings;
        if (s) {
          if (key === "outline-capture-enabled") s.outlineCaptureEnabled = value !== false;
          else if (key === "outline-capture-max-level") {
            const n = Number(value);
            s.outlineCaptureMaxLevel = Number.isFinite(n) ? Math.max(1, Math.min(6, Math.round(n))) : 3;
          } else if (key === "outline-capture-paste-mode") {
            s.outlineCapturePasteMode = value === "confirm" || value === "off" ? value : "silent";
          } else if (key === "outline-capture-rename-merge-sec") {
            const n = Number(value);
            s.outlineCaptureRenameMergeSec = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 120;
          }
        }
      }
      if (key === "editor-change-ruler" || key.startsWith("change-ruler-")) {
        const ruler = legacyHost?.changeRuler as { scheduleAll?: () => void } | null | undefined;
        ruler?.scheduleAll?.();
      }
      if (key === "channel-min-rating") {
        try {
          for (const leaf of services.appPort.workspace.getLeavesOfType(CHANNEL_VIEW_TYPE)) {
            (leaf.view as { refreshFromSettings?: () => void }).refreshFromSettings?.();
          }
        } catch {
          // 视图可能正在卸载/关闭；下次打开会按新设置重建，不阻塞设置保存
        }
      }
      // 2026-12-27：标签根 / 忽略范围 / 未完成笔记阈值改变后，刷新已打开的 01 视图（读时投影已更新）
      if (
        key.startsWith("km-tag-") ||
        key.startsWith("tag-tree-") ||
        key === "ignore-folders" ||
        key === "excluded-tags" ||
        key.startsWith("incomplete-")
      ) {
        try {
          const types = ["vault-changelog-tag-tree", "vault-changelog-knowledge-map", "vault-changelog-incomplete-notes"];
          for (const type of types) {
            for (const leaf of services.appPort.workspace.getLeavesOfType(type)) {
              const v = leaf.view as { refresh?: () => void; scheduleRender?: () => void; render?: () => void };
              if (typeof v.refresh === "function") v.refresh();
              else if (typeof v.scheduleRender === "function") v.scheduleRender();
              else v.render?.();
            }
          }
        } catch {
          // 视图未打开或正在卸载时忽略；重开即按新值渲染
        }
      }
      if (!EXPLORER_SETTING_KEYS.has(key)) return;
      explorerCtl?.apply();
    },
    /**
     * P6-1：一键清缓存后作废内存索引。fragment-index（跨文档角标底料）有 `invalidate()`
     * 会连内存带落盘索引一起丢；下次 ensureBuilt 从源重建。已开视图由装配根的
     * 空路径 file-changed 统一重取，这里只负责把旧内存数据丢掉。
     */
    onCacheCleared(): void {
      const fi = legacyHost?.fragIndex as unknown as { invalidate?: () => Promise<void> } | undefined;
      void fi?.invalidate?.().catch(() => undefined);
    },
    onload(ctx: ModuleContext): void {
      disposers = [];

      // 01 搬迁件的宿主：`app` 是装配根造的白名单门面，`settings`/`saveSettings` 映射到内核的桶
      // M3-77：装配同时产出快照后端（`backend`），它的 `dispose()` 必须挂进下面的 disposers，
      // 否则卸载后 vault 事件还在、`ensureBaseline` 的 debounce 还活着，实机重载会看到重复写入。
      const { host, backend, outlineCapture } = createLegacyChangelogHost(ctx, services.appPort, services.editor, services.manifest);
      legacyHost = host;
      disposers.push(() => backend.dispose());
      disposers.push(() => {
        outlineCapture.dispose();
        legacyHost = null;
      });
      // 历史方案 v3 P0：编辑器左侧悬浮「历史版本」面板（Markdown 视图把手 → 版本时间轴 / 对比当前稿 / 导出 / 恢复）。
      // 纯 UI 浮层，读 host.changeSource（快照后端就绪后才有值）；卸载时销毁，避免残留 DOM 与 workspace 事件。
      try {
        const historyPanel = new HistoryPanelManager({ app: host.app as never, plugin: host as never });
        historyPanel.start();
        disposers.push(() => historyPanel.destroy());
      } catch (e) {
        console.warn("[workbench] 历史版本悬浮面板初始化失败（不影响其它 01 能力）", e);
      }

      // M3-83：设置区的值在"读的那一刻"投影到宿主（编号根等），见 bindSettingsProjection 的注释
      bindSettingsProjection(host, ctx);
      // 2026-12-18：当前块指示器两键（底色 / 竖条）落到 body 类；改设置时 onSettingsChanged 实时重同步
      applyBlockOpsFocus(host);
      disposers.push(() => clearBlockOpsFocus());

      /**
       * M3-89 · 文件浏览器增强 + 使用轨迹：01 最后一块"只存在于旧主类"的非视图能力。
       *
       * 必须落在这里（`bindSettingsProjection` 之后）：增强一启用就读 `settings.explorerEnhance`，
       * 而那是投影 getter，早一步读到的还是 STATE_FIELDS 的静态快照。
       * 三件全部寄在宿主上（搬迁件直接读 `plugin.wordScanner` / `plugin.usage`）。
       */
      explorerCtl = installExplorer(host, ctx, services.appPort);
      disposers.push(() => {
        explorerCtl?.dispose();
        explorerCtl = null;
      });

      /**
       * M3-48 · A1-1：编辑器侧首个能力落地 —— 本文重复片段底色 + 状态栏计数。
       *
       * 三件缺一不可（docs/68 §8 量出来的）：
       *   ① 扩展本体（StateField + 点击弹面板）：`docDupExtension`
       *   ② 驱动器：旧主类在 `editor-change` 调 `docDup.schedule(path, cm)`、在 `active-leaf-change`
       *      调 `docDup.scheduleActive()`（legacy main.ts:720/732）。没有这两行，StateField 永远空集。
       *   ③ 状态栏 `attachStatusBar`（内部自己判 Platform.isMobile）。
       * 开关沿用旧默认（`trackExtensions: ["md"]`，已补进 host.settings）；上色开关在设置面板未搬，暂不做门控。
       */
      if (services.editor) {
        const editorPort = services.editor;
        // host.docDup 在类型上是 unknown（宿主契约按索引签名兜底），到这一层才收窄成真类
        const docDup = host.docDup as unknown as DocDupManager;
        editorPort.registerExtension(docDupExtension(host as never));
        editorPort.onEditorChange((path, cmView) => docDup.schedule(path, cmView as never));
        editorPort.onActiveLeafChange(() => docDup.scheduleActive());
        docDup.attachStatusBar(() => void ctx.navigate.openView("vault-changelog-doc-dup"));

        /**
         * M3-49 · A1-2：跨文档重复角标（区间虚线 + 尾部 ×N）。
         *
         * 扩展本体自带一个"切换文件才重建"的 updateListener，但它读的是 `fragIndex`：
         * **索引不重建，角标就永远是旧数据**（改了别的笔记、删了文件、改名，正文里那几处还挂在原位）。
         * 旧主类用三处 vault 事件做增量（legacy main.ts:2233 / 2253 / 2273），这里照搬语义：
         *   · modify / create / delete → `refreshPath(path)`（delete 时文件已不在，内部直接 drop）
         *   · rename → `refreshPath(oldPath)`（drop 旧条目）+ `refreshPath(newPath)`（重算）
         *     —— M3-51 起 `file-changed` 带 `oldPath`，不必再退化成全量 `ensureBuilt`；
         *     万一调用方没给 oldPath，才回退那一手。
         * 索引本身仍是懒启动（打开「重复片段」视图时 `ensureBuilt`），与旧插件一致，本批不预热。
         */
        const fragIndex = host.fragIndex as unknown as FragmentIndexManager;
        const redrawFrag = (): void => notifyFragBadge(host as never);
        editorPort.registerExtension(fragmentBadgeExtension(host as never));
        disposers.push(
          ctx.events.on("file-changed", (e) => {
            if (!fragIndex.isBuilt) return; // 没建过索引就没有角标要维护
            if (e.kind === "rename") {
              if (e.oldPath) {
                void fragIndex
                  .refreshPath(e.oldPath)
                  .then(() => fragIndex.refreshPath(e.path))
                  .then(redrawFrag);
              } else {
                void fragIndex.ensureBuilt().then(redrawFrag);
              }
              return;
            }
            void fragIndex.refreshPath(e.path).then(redrawFrag);
          }),
        );

        /**
         * M3-50 · A1-3：跨文档「手动基准」——基准底色 + 虚线 + 尾部 ×N，命中处虚线 + 行尾伪双链。
         *
         * 与 A1-2 的分界：自动扫描那套是"系统在全库找出来的"，这套是"用户亲手标记的基准"，
         * 两条线共用同一种虚线语言，靠角标形态区分（`.vc-frag-badge` vs `.vc-xdup-count`）。
         *
         * 扩展本体（`cross-doc.ts`）自带两件驱动：切文件重建（`CROSS_LAST_PATH`）、
         * 点命中区间弹面板（`domEventHandlers`）—— 这点与 fragmentBadge 同款，不需要外部事件接。
         * 所以本项缺的不是"驱动器"，而是另外三样：
         *   ① 扩展注册；
         *   ② **数据地基**：`settings.crossDocBaselines` / `crossDocIgnored` 原先不在 STATE_FIELDS，
         *      `CrossDocManager.list()` 恒读 undefined → 标记后重开就没了（已补进 state-fields）；
         *   ③ **入口命令**：旧插件靠两条命令标记 / 重扫，而视图空态与「怎么标记」提示都直接写着
         *      "在命令面板执行「把选中文字标为跨文档基准」"—— 命令不接，这个功能在界面上没有入口。
         * 命令 id 沿用旧 id（用户若在旧插件绑过快捷键，至少能照着同一条 id 重绑）。
         */
        const crossDoc = getCrossDoc(host as never);
        editorPort.registerExtension(crossDocExtension(host as never));
        editorPort.registerCommand({
          id: "mark-cross-doc-baseline",
          name: "跨文档基准：标记选中文字并扫描全库",
          editorCallback: (editor) => void crossDoc.markFromSelection(editor as never),
        });
        editorPort.registerCommand({
          id: "rescan-cross-doc-baselines",
          name: "跨文档基准：重新扫描全库",
          callback: () => void crossDoc.rescanAll(),
        });
        editorPort.registerCommand({
          id: "cancel-cross-doc-scan",
          name: "跨文档基准：取消扫描",
          callback: () => crossDoc.cancel(),
        });

        /**
         * M3-51 · A1-4：行内块引用（`[[文件#^锚点]]` / `![[文件#^锚点]]`）。
         *
         * 两条**互相独立**的渲染通道，缺一条就只在一半场景生效：
         *   ① 编辑模式：`blockRefInlineExtension`（StateField 装饰 + 点击/悬停交互）
         *   ② 阅读模式 / 悬停预览 / 整页嵌入内部：`registerBlockRefReading`（MarkdownPostProcessor）
         *      —— 少了 ②，带 `!` 的嵌入会被 Obsidian 画成块级卡片、把段落撑开（旧插件 2026-10-12 为此补的）。
         *
         * 驱动器照 legacy `main.ts:2230 / 2249 / 2268`：
         *   · modify → `scheduleBlockRefRefresh`（内部 250ms 防抖，连续保存不风暴）
         *   · delete → 摘掉该文件贡献的锚点 + 反向条目 + 重画（角标可能因此消失）
         *   · rename → 旧路径摘条目 + 新路径重入索引
         *
         * 索引**不预热**：`ensureFileLoaded` 在渲染到某条引用时按需读源文件入索引，旧插件同样如此。
         * 所以本项不需要"预热那一批"，只要驱动在、两条通道都注册上。
         */
        editorPort.registerExtension(blockRefInlineExtension(host as never));
        registerBlockRefReading(host as never);
        // P2-3：阅读模式只读差异（与历史面板「对比差异」共用一份 sharedDiffSession；只挂装饰不改正文）
        disposers.push(registerReadingDiff(host as never));
        disposers.push(
          ctx.events.on("file-changed", (e) => {
            const rt = getBlockRefRuntime(host as never);
            if (e.kind === "modify") {
              scheduleBlockRefRefresh(host as never, e.path);
              return;
            }
            if (e.kind === "delete") {
              rt.index.removeFile(e.path);
              rt.lines.delete(e.path);
              notifyBlockRefRedraw(host as never);
              return;
            }
            if (e.kind === "rename" && e.oldPath) {
              rt.index.removeFile(e.oldPath);
              rt.lines.delete(e.oldPath);
            }
            // rename 的新路径 / 新建文件都要入索引（引用化补出的新锚点也要立刻可搜）
            if (e.kind === "rename" || e.kind === "create") {
              void refreshBlockRefFiles(host as never, [e.path]);
            }
          }),
        );

        /**
         * M3-54 · A2-3：智能自动补全（IDE 式）+ 轻量排版整理（Linter）。
         *
         * 两件在旧插件里都是"主类上的一个实例 + 几个事件钩子"，量出来缺的完全不是算法
         *（`core/completion.ts` 21.2KB、`core/linter.ts` 18.9KB 都已搬且字节一致），而是：
         *   ① 补全要 `registerEditorSuggest` —— 不注册，实例在、输入时什么都不弹，**不报错**；
         *   ② 整理要三个钩子：`editor-change` 标脏、`active-leaf-change` 决定"离开才整理"、
         *      vault `modify` 走"保存即整理"；缺任一，开关打开也不会动；
         *   ③ 两组的设置键必须进状态桶（`linter` / `completion`）+ 归一化，否则读到 undefined 静默不工作。
         *
         * 入口命令照旧 id 三条（`open-linter` / `lint-current-note` / `undo-lint`）：
         * 旧插件里排版整理唯一的界面入口就是这三条命令，不接就没有任何办法打开那个模态。
         */
        const linter = host.linter;
        const completion = host.completionSuggest;
        editorPort.registerEditorSuggest(completion);
        editorPort.onEditorChange((path) => {
          // 标脏只认 Markdown（LinterManager.onEditorChange 自己也会再判一次 extension）
          const file = host.app.vault.getAbstractFileByPath(path);
          if (file) linter.onEditorChange(file as never);
          // 补全：当前文档词表按文件增量重建（旧 main.ts:708 附近同款）
          completion.markDirty(path);
        });
        editorPort.onActiveLeafChange(() => linter.onActiveLeafChange());
        disposers.push(
          ctx.events.on("file-changed", (e) => {
            if (e.kind !== "modify" && e.kind !== "create") return;
            const file = host.app.vault.getAbstractFileByPath(e.path);
            if (!file) return;
            if (e.kind === "modify") linter.onModify(file as never);
            completion.markDirty(e.path);
          }),
        );

        editorPort.registerCommand({
          id: "open-linter",
          name: "工作台：排版整理（空行 / 修改时间属性）",
          // 模态本体已搬（`ui/linter-modal.ts`），它 `extends ModalShell`，构造要 (app, plugin)。
          // 静态 import 而不是 `import()`：插件是 CJS 单包，动态 import 要么被内联（等于静态）、
          // 要么在真机上留下一个按相对路径找模块的分支 —— 后者在 Obsidian 里必然失败，不必留这个赌。
          callback: () => {
            new LinterModal(host.app as never, host as never).open();
          },
        });
        editorPort.registerCommand({
          id: "lint-current-note",
          name: "工作台：排版整理当前笔记",
          editorCallback: (editor) => {
            const file = host.app.workspace.getActiveFile();
            if (!file) {
              new Notice("请先打开一个 Markdown 笔记");
              return;
            }
            void editor;
            void linter
              .run(file as never)
              .then((ok) =>
                new Notice(ok ? "已整理当前笔记" : "当前笔记无需整理"),
              )
              .catch((e: unknown) =>
                new Notice(`整理失败：${String((e as Error)?.message ?? e)}`),
              );
          },
        });
        editorPort.registerCommand({
          id: "undo-lint",
          name: "工作台：撤销上一次排版整理",
          callback: () => {
            void undoLint(host as never);
          },
        });

        /**
         * M3-75 · B2-1：01 的**视图打开类命令 22 条**（legacy `commands/register.ts` 的 `open-*`）。
         *
         * 这批全是「按一个旧 view id 把视图拉起来」，看上去一条 `openView` 就够，实际量出两处
         * 不能一把梭：
         *   ① **落点**：旧命令写 `activateView(TYPE, "right"|"left")`，其中 `open-card-workspace`
         *      与 `open-card-workspace-main` 是**同一个 view type 的两种落点**。合一的 `openView`
         *      默认按导航索引决定落点（口径一处定义），并为这两条开了 `side` 覆盖口。
         *   ② **落点表与旧命令打架两处**：`outline-by-date` 导航索引写的 left、旧命令与它自己的
         *      文案都是「右侧栏」；`card-workspace` 导航索引 main、旧命令还有一条 left。前者已把
         *      索引改回 right，后者靠 `open-card-workspace` 的 `side: "left"` 显式覆盖。
         *
         * 两条不是纯跳转的（`open-cross-doc` 切「手动基准」页签、`open-doc-dup` 解释高亮为何没色）
         * 也已接，行为照旧实现（含 60ms 一帧的等待）。
         */
        const registeredViews = registerChangelogViewCommands(
          (command) => editorPort.registerCommand(command),
          {
            openView: (view, opts) => ctx.navigate.openView(view, opts),
            openDocDupBaselines: () => {
              const leaf = host.app.workspace.getLeavesOfType("vault-changelog-doc-dup")[0];
              const direct = leaf?.view as { openBaselines?: () => void } | undefined;
              if (direct?.openBaselines) {
                direct.openBaselines();
                return;
              }
              // 融合 5：重复片段已内嵌进治理中心，旧独立叶不存在时从治理中心取内嵌实例
              const govLeaf = host.app.workspace.getLeavesOfType("workbench-outline-governance")[0];
              const gov = govLeaf?.view as
                | { openChild?: (viewId: string) => { openBaselines?: () => void } | null }
                | undefined;
              gov?.openChild?.("vault-changelog-doc-dup")?.openBaselines?.();
            },
            isDocDupHighlightOn: () =>
              (host.settings as unknown as { docDupHighlight?: boolean }).docDupHighlight !== false,
            notice: (message) => new Notice(message),
          },
        );
        ctx.log(`命令就位 · 01 视图打开类 ${registeredViews} 条`);

        /**
         * M3-76 · B2-2：01 的**动作类首批 12 条**。
         *
         * 与视图批分开的理由不只是"文件太长"：这批每条都要真调一个业务函数，风险集中在
         * 「调用的搬入件在不在、拿不到的能力怎么转」而不是「表填没填对」。所以：
         *   · 能调搬入件的（`createInCaptureBox` / `undoLastExportBatch` / 三条阅读进度）一律调搬入件，不在模块层重写；
         *   · 需要"视图实例上的方法"的（频道切换、补录条目）靠 `getView` 探测，与旧插件同序（先开再调）；
         *   · **依赖未搬后端的命令不注册**（`changeSource` / `snapshot` / `outlineCapture` / `popBulkUndo`：
         *     每日旬报、变动日志、导出月报、索引体检、重建基线、撤销大纲收录、批量属性撤销…），
         *     注册了就是"点了没反应"的假命令，比不放更糟 —— 等后端搬迁批一起接。
         */
        const registeredActions = registerChangelogActionCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 动作类 ${registeredActions} 条`);

        /**
         * M3-78：**后端依赖类 17 条**（快照后端 M3-77 就位后才第一次能真干活）。
         *
         * 与动作批分开的理由：这批的失败模式是"后端没就绪 / 存储目录里没数据"，
         * 而不是"业务函数调错"。所以统一走 `srcOf(deps)` 判空 + 照抄 legacy 的「后端未就绪」文案，
         * 不做"没后端就静默返回"。
         *
         * 仍然**不注册**的（见 `misc-commands.ts` / `backend-commands.ts` 文件头的逐条理由）：
         * `undo-last-outline-capture`（`OutlineCaptureRuntime` 没搬）、`debug-explorer-decor`（`ExplorerEnhance` 没搬）。
         * `chronicle-stats` 已在 M3-87 接回（账本写入侧同批接到 `host/backend.ts` 的 vault 事件上），
         * 不再是"只读不写"的假命令。
         * 原先一并列在这里的 `open-period-report` / 时间旅行三条 / `bulk-props-*` 三条，
         * 已由 M3-79 的模态批接回（见下面第四段）。
         */
        const registeredBackend = registerChangelogBackendCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 后端依赖类 ${registeredBackend} 条`);

        /**
         * M3-79：**模态类 7 条**。
         *
         * 这批在 M3-78 时被明确"不接"，因为三个依赖没到位：`PeriodReportModal` 没搬、
         * `TimeTravelManager` 没搬、宿主上没批量撤销栈。M3-79 一次补齐，命令体只剩
         * "取活动文件 → 开模态"，真正的工作在模态内部。
         */
        const registeredModal = registerChangelogModalCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 模态类 ${registeredModal} 条`);

        /**
         * M3-80：**体检 / 格式 / 重构类 11 条**。
         *
         * 这批的闸门都在模态与写事务内部（扫描→预览→二次确认→备份→整批撤销），
         * 命令体只负责把入口接上。3 条走编辑器通道（补全 / 重构大纲 / 两级分流），与旧实现一致。
         */
        const registeredCuration = registerChangelogCurationCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 体检格式重构类 ${registeredCuration} 条`);

        /**
         * M3-81：**编号 / 整理台 + 大纲领域 10 条**。
         *
         * 编号 6 条：级联补齐、在此新建编号笔记 / 文件夹、整理台、为当前笔记分配编号、撤销上次整理；
         * 领域 4 条：插入大纲领域（编辑器通道）、撤销上次插入、领域汇总、领域变体体检。
         *
         * 与旧版唯一的行为差异写在 `organize-commands.ts` 文件头：旧命令层那道
         * 「roots 为空就拒绝」的门槛没有搬 —— core 的 `resolveNumberingRoot` 本就自动发现编号根，
         * 而合一暂无双列设置页，照抄门槛等于四条命令永远弹「请先去设置里配」。
         */
        const registeredOrganize = registerChangelogOrganizeCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 编号整理与大纲领域类 ${registeredOrganize} 条`);

        /**
         * M3-82：**编辑器侧 4 条**（来源是旧主类 `main.ts` 的 `addCommand`，不在 `register.ts` 里）。
         *
         * 这批是"从没进过账"的一块：旧口径 94 条漏了 `main.ts` 的 24 条，真实总数 112。
         * 本批只接依赖已全在仓里的 4 条 —— 划线 / 删除线两条只需 `core/underline.ts` 的两个纯函数，
         * 删删除线内容搬入 `ui/strike-delete-modal.ts`（1.4KB），当前位置新建编号笔记复用 M3-81 的 `createNumberedNoteAtCurrent`。
         * 其余 17 条的依赖逐条写在 `editor-commands.ts` 文件头，下次不用重新量。
         */
        const registeredEditor = registerChangelogEditorCommands(
          (command) => editorPort.registerCommand(command),
          {
            host,
            getView: (type) => host.app.workspace.getLeavesOfType(type)[0]?.view,
            notice: (message, timeout) => new Notice(message, timeout),
            openView: (view, opts) => ctx.navigate.openView(view, opts),
          },
        );
        ctx.log(`命令就位 · 01 编辑器侧 ${registeredEditor} 条`);

        /**
         * 第八段 · M3-84：诊断与使用日志 3 条 + 异常清理 2 条里的 4 条。
         *
         * `diagnose-view-switcher` **不在这里**：它挂在 `side-switcher.ts` 上，而那份文件静态依赖
         * `FunctionMenuModal`（38.8KB）。P3 要重做头部外壳，现在搬等于做两遍 —— 不注册、不造假入口。
         * 其余三条与两条清理的依赖都已在仓（usage-log / tag-clean / diagnostics 本批搬入，
         * fileLock / swallow / modal-shell / empty-state / catalog / bulk-props / prop-clean 早已在位）。
         */
        registerChangelogDiagnosticCommands(host, ctx, editorPort);
        ctx.log(`命令就位 · 01 诊断与清理 ${CHANGELOG_DIAGNOSTIC_COMMANDS.length} 条`);

        /**
         * 第九段 · M3-85：编辑器右侧「变更总览条」——**扩展 + 九条命令一起上**。
         *
         * 这一批不能只注册命令：九条命令全是"先 `getStrip(cm)` 再转手"，
         * 而 strip 是 CM6 扩展在 `cm-editor` 上挂在的实例（`changeRulerExtension`）。
         * 扩展不注册 → `getStrip` 永远 undefined → 九条命令全部静默空转，命令面板里却在，
         * 属于最坏的那种"看起来做了"。所以两件事必须同批：`registerExtension` + `registerCommand`。
         *
         * 旧主类在 `main.ts:569-570` 就是这么配对的（`new ChangeRulerManager` 紧跟
         * `registerEditorExtension(changeRulerExtension(...))`）。
         */
        const ruler = host.changeRuler as
          | Parameters<typeof changeRulerExtension>[0]
          | null
          | undefined;
        if (ruler) {
          editorPort.registerExtension(changeRulerExtension(ruler));
          // 2026-12-30 审查修复：管理器构造时在 window 上挂了 wb-change-ruler-compare 监听，
          // 模块卸载/插件重载时必须 dispose（摘监听 + 清定时器 + 拆总览条），否则每次重载留一份旧实例。
          if (typeof (ruler as { dispose?: () => void }).dispose === "function") {
            const rulerRef = ruler as unknown as { dispose: () => void };
            disposers.push(() => rulerRef.dispose());
          }
          const registeredRuler = registerChangelogChangeRulerCommands(host, ctx, editorPort);
          ctx.log(`命令就位 · 01 变更总览条 ${registeredRuler} 条（含 CM6 扩展）`);
        } else {
          ctx.log("变更总览条未启用：宿主上没有 changeRuler 实例（九条命令一并跳过）");
        }

        /**
         * 第十段 · M3-86：块操作 —— 两条命令 + 手柄扩展 + 首次引导同批。
         *
         * 与第九段同理：命令只是"取块 → 开条"，呈现全在 block-handle 的 CM6 扩展上。
         * 扩展不注册 → 命令能开条但正文没有手柄，"已选 N 块"也画不出标记。
         * 旧主类 `main.ts:592-645` 就是三段挨着写的。
         *
         * `blockOpsFocus*`（当前块聚焦高亮）与 `SelectionMenuHost`（移动端选段即弹）**不在这里**：
         * 前者是主类 `applyBlockOpsFocus()` 往编辑器根挂类，后者独立于块操作 —— 各另批。
         */
        const registeredBlock = registerChangelogBlockCommands(host, ctx, editorPort);
        ctx.log(`命令就位 · 01 块操作 ${registeredBlock} 条（含手柄 CM6 扩展与首次引导）`);

        /**
         * 第十一段 · M3-87：今天面板 1 条 + 杂项 2 条（新建任务 / 编年史统计）。
         *
         * 这批不需要编辑器，走 app 级 `callback`（与后端依赖类同口径）。
         * 今天的真实渲染在 `ports/01/ui/today-panel.ts`（仪表盘首屏同一份），本批只补了 1,578B 的
         * `ui/today-modal.ts` 壳子；编年史统计的前提是账本**写侧已接**（`host/backend.ts` 四个 vault 钩子）。
         */
        const registeredMisc = registerChangelogMiscCommands(
          (command) => editorPort.registerCommand(command),
          host,
        );
        ctx.log(`命令就位 · 01 今天与杂项 ${registeredMisc} 条`);
      }

      // 只订阅自己关心的：文件变动。M1-2 起由这里驱动最近事件列表刷新
      disposers.push(ctx.events.on("file-changed", () => {}));

      // M1 连续滚动：三插件融为一体后的第一个"新视图样板"。
      // 数据只读走已搬的 changeSource；状态（面板三态 / 月份 / 筛选 / 排序）走界面状态桶。
      ctx.views.register(
        CONTINUOUS_SCROLL_VIEW_TYPE,
        (leaf) =>
          new ContinuousScrollView(leaf as WorkspaceLeaf, {
            host,
            state: ctx.settings.state,
            events: ctx.events,
          }),
        "变动长卷",
      );

      // 编年史独立视图（v6 设计系统首个样板）：复用 chronicle 账本与 chronicle-story 纯函数，
      // 只重写渲染层；落点主区，工具行收敛为搜索 + 筛选，窄屏不换行。
      ctx.views.register(
        CHRONICLE_VIEW_TYPE,
        (leaf) => new ChronicleView(leaf as WorkspaceLeaf),
        "编年史",
      );

      // 检索台独立视图：统一检索（全文/标题/大纲/标签/路径/否定/OR）+ 可保存检索式配方；
      // 状态与配方走界面状态桶，默认落主区，窄屏两栏改抽屉。
      ctx.views.register(
        SEARCH_CONSOLE_VIEW_TYPE,
        (leaf) =>
          new SearchConsoleView(leaf as WorkspaceLeaf, {
            state: ctx.settings.state,
          }),
        "检索台",
      );

      // M3-1：文档标记。01 里最干净的一个视图 —— 全文没有一处 `plugin.` 解引用，全靠 `this.app`。
      ctx.views.register(
        "vault-changelog-underlines",
        (leaf) => new UnderlineView(leaf as WorkspaceLeaf, host as never),
        "文档标记",
      );

      // M3-2：同步块管理。要 `plugin.app`（vault 读面 + 失链快照写）、`settings.headCollapsed`、
      // 以及块引用 runtime（由搬迁件自己挂在宿主上）。
      ctx.views.register(
        "vault-changelog-sync-refs",
        (leaf) => new SyncRefsView(leaf as WorkspaceLeaf, host as never),
        "同步块管理",
      );

      // M3-3：频道。要 7 个结构化字段（频道目录、静音表、访问/窥视计数、上次频道、标签根）
      // 与 `saveSettings`；这些字段暂落状态桶（设置控件装不下结构化对象，见 host.ts 的说明）。
      ctx.views.register(
        "vault-changelog-channel",
        (leaf) => new ChannelView(leaf as WorkspaceLeaf, host as never),
        "频道",
      );

      // M3-4：任务中心（全局中枢）。要 13 个设置字段 + `saveSettings` + `activateView`（映射 navigate.openView）。
      // 跨插件的 `plugin.blocks` / `getCrossStats` / `openCrossView` 旧代码都用 `?.` 与 typeof 判过，
      // 这里**故意不提供**：没有就按"未装 02/高亮块"处理，而不是假装有数据。
      ctx.views.register(
        "vault-changelog-task-center",
        (leaf) => new TaskCenterView(leaf as WorkspaceLeaf, host as never),
        "任务中枢",
      );

      // M3-5：阅读日历。要 `app`（getLeaf().openFile 打开笔记）、`activateView`（跳书架，返回 Promise）、
      // `focusBookshelfNote`（书架的定位能力，书架未搬 → 降级为直接打开笔记，见 host.ts）。
      // 顺带把 01 的共享组件件 `ui/components.ts`（92.8KB）搬进来 —— 后面的阅读画像/首页/书架都吃它，只落一次。
      ctx.views.register(
        "vault-changelog-reading-calendar",
        (leaf) => new ReadingCalendarView(leaf as WorkspaceLeaf, host as never),
        "阅读日历",
      );

      // M3-6：阅读画像。9 个统计模块卡，按钮几乎全是"去书架"（activateView + focusBookshelfNote），
      // 两样都在宿主机上；书架未搬时跳转只记日志、定位降级为打开笔记（见 host.ts）。
      ctx.views.register(
        "vault-changelog-reading-profile",
        (leaf) => new ReadingProfileView(leaf as WorkspaceLeaf, host as never),
        "阅读画像",
      );

      // M3-6：首页（开机落点）。读 `settings.capture`（ensureCaptureSettings）与 `activateView`；
      // 它本身是个目录页 —— 卡片指向的其它视图没搬时不会假跳（activateView 未注册只记日志）。
      ctx.views.register(
        "vault-changelog-home",
        (leaf) => new HomeView(leaf as WorkspaceLeaf, host as never),
        "首页",
      );

      // P0 亮点 · 年度之书（三合一）：年度主册 + 主题季 + 回声墙。
      ctx.views.register(
        ANNUAL_BOOK_VIEW_TYPE,
        (leaf) => new AnnualBookView(leaf as WorkspaceLeaf, host as never),
        "年度之书",
      );

      // M3-7：书架（仓库书架）。01 里最大的一件（143.5KB / 闭包 48 文件）。
      // 它要 `plugin.store`（真 ChangelogStore 实例，onOpen 第一句就 subscribe）、
      // `readingProfileRefresh`（改状态后联动刷新阅读画像）、`changeSource`（**故意不给**：
      // 那是 git/快照后端，未搬；书架里所有取数点都写了 `src?.getAllEntries`，没后端就只显示无版本数据）。
      ctx.views.register(
        "vault-changelog-bookshelf",
        (leaf) => new BookshelfView(leaf as WorkspaceLeaf, host as never),
        "仓库书架",
      );

      // M3-8：标签树 / 属性树 / 未完成笔记 —— 一批三个，都是"吃索引、不动后端"的树与清单。
      // 三者共用 `ui/dom.ts`（真 DOM 小工具）与 `ui/expand-collapse.ts`（折叠态），
      // 属性树还 import 了标签树的类（两棵树同一套渲染语言），所以必须按这个顺序搬：
      // 标签树先落，属性树只补 5 个文件（含 66.7KB 视图本体），未完成笔记再补 6 个。
      // 标签树要 `plugin.store`（真实例，已就位）+ `changeSource`（**仍不给**，它的两处取历史
      // 都写成 `src?.getFileHistory` / `if (!src?.getCochangeIndex)`，没后端就退成"无共变/无历史"）。
      ctx.views.register(
        "vault-changelog-tag-tree",
        (leaf) => new TagTreeView(leaf as WorkspaceLeaf, host as never),
        "标签树",
      );

      ctx.views.register(
        "vault-changelog-property-tree",
        (leaf) => new PropertyTreeView(leaf as WorkspaceLeaf, host as never),
        "属性树",
      );

      ctx.views.register(
        "vault-changelog-incomplete-notes",
        (leaf) => new IncompleteNotesView(leaf as WorkspaceLeaf, host as never),
        "未完成笔记",
      );

      // M3-9：变动面板（右栏）+ 知识地图 —— 面板先搬，地图才便宜。
      // 面板要吃 `store`（真实例，三处联动）、`lastSessionAt`（"自打开以来"那一格的基准，
      // 旧主类在 onload 里取 `settings.lastOpenAt ?? 7 天前` 再刷新，host 照抄）与 `changeSource`（**仍是 null**）。
      ctx.views.register(
        "vault-changelog-panel",
        (leaf) => new ChangelogPanelView(leaf as WorkspaceLeaf, host as never),
        "变动面板",
      );

      // 知识地图：`import` 了面板的类（同一套月份筛选），另有 treemap + 仓库历史卡。
      // 它还要 `activateView`（点方块跳到对应视图），已在 M3-4 就位。
      ctx.views.register(
        "vault-changelog-knowledge-map",
        (leaf) => new KnowledgeMapView(leaf as WorkspaceLeaf, host as never),
        "知识地图",
      );

      // M3-10：变动浏览器（51.8KB / 闭包 32 文件 / 边际 4 文件 71.3KB）。
      // 它是 01 的"仓库变动"总览页：按天分组列出变更笔记，右上可切范围、看事件徽章、翻日志。
      // 依赖面只有四个：`store`（真实例）、`settings.explorerEventBadges`（真默认 true，已进 STATE_FIELDS）、
      // `events`（**本批新造的真 EventsStore**，读 `.repo-dashboard/events.json`；文件不存在就是无徽章，
      // 与旧插件首次使用时的表现一致）、`changeSource`（**仍是 null** —— git/快照后端未搬，
      // 视图里所有取数点都是 `this.src?.x`，没有后端就走"无版本数据"分支，不崩）。
      ctx.views.register(
        "vault-changelog-explorer",
        (leaf) => new ChangelogExplorerView(leaf as WorkspaceLeaf, host as never),
        "变动浏览器",
      );

      // M3-11：时光回廊（日历）。51.8KB 那类中型件里最"重后端"的一件：闭包 40 文件、边际 9 文件 125KB。
      // 依赖面只有四个 —— `store`（真实例）、`settings.chronicleEnabled`（旧默认 true，已进 STATE_FIELDS，
      // 不进表视图会当"编年史关了"、页签静默消失）、`saveSettings`（切页签时记状态）、
      // `changeSource`（**仍是 null**：月份格里的变动数、当日改动清单要靠它，没后端就停在空态）。
      // 顺带落下 01 的"故事层"：`corridor-story`（走廊）、`core/chronicle-story`（编年史）、`ui/diff-view`、
      // `ui/week-change-chart` —— 后面的 dashboard 与 doc-dup 还要用，先落一次。
      ctx.views.register(
        "vault-changelog-calendar",
        (leaf) => new CalendarView(leaf as WorkspaceLeaf, host as never),
        "时光回廊",
      );

      // M3-12：大纲按日期（93.5KB 视图本体 + 6 个核心件，边际 7 文件 130KB）。
      // 它是 01 里**第一个真用事件台账写侧**的视图：日期改写 / 清理 / 备注都走 `events.add/update/remove`
      // （M3-10 把 EventsStore 造成真类，这里直接吃）。做法是写 `.repo-dashboard/events.json`，
      // 走 `writeTextAtomic`（写 tmp → rename，rename 不可用就退回覆盖写 + 读回校验）。
      // 两处**明确降级**（旧代码自己写了 `?.`，不是我们硬塞空实现）：
      //   · `outlineCapture?.captureImportedOn` —— 导入大纲的采集运行时（`OutlineCaptureRuntime`）没搬，
      //     那两颗按钮点了不报错也不干活；
      //   · `snapshot ?? null` —— 快照历史后端没搬，"写入历史"列恒空（`OutlineWriteHistory` 照建，只是没后端）。
      ctx.views.register(
        "vault-changelog-outline-by-date",
        (leaf) => new OutlineByDateView(leaf as WorkspaceLeaf, host as never),
        "大纲按日期",
      );

      // M3-13：高级搜索（01 最大的单视图之一，视图本体 182.8KB）。闭包 26 文件、边际 11 个 236KB。
      // 这批和前几件不同之处在于：它**直接调 `plugin.<业务方法>`**（`addSavedPhrase` / `removeSavedPhrase` /
      // `renameSavedPhrase`）。这三个方法在旧主类 `main.ts:1412/1574/1581`，既不在设置系统也不在任何被搬模块里，
      // 所以按 M2-11 的做法**抄进 host**（逐句照抄，只换拿依赖的方式）。
      // 宿主面同时扩了两项：`workspace.on`（"回到搜索"胶囊跟活动文档显隐）与 `setActiveLeaf`
      // （点结果时切到已打开的 leaf；这行旧代码**没有判空**，缺了就抛）。
      // 13 个结构化设置字段全进 STATE_FIELDS —— 它们都在视图内可写，漏一个就是"刚存的搜索式刷新后不见了"。
      ctx.views.register(
        "vault-changelog-ai-search",
        (leaf) => new AiSearchView(leaf as WorkspaceLeaf, host as never),
        "高级搜索",
      );

      // M3-14：重复片段 / 重复文档（视图本体 75.4KB + 7 个新件，边际 190KB）。01 里最后一个"带子系统"的中型件。
      // 与前面各批最关键的不同：它要两个**编辑器侧管理器**，旧主类 `main.ts:554/558` 各 `new` 一个 ——
      //   · `docDup`（`ui/doc-dup-decor`，本文重复高亮 + 状态栏计数 + 去重模态）
      //   · `fragIndex`（`ui/fragment-index`，跨文档片段索引，落盘 `.repo-dashboard/frag-index.json`）
      // host 里照造真实例。**但两个 CM6 编辑器扩展没接**（`docDupExtension` / `fragmentBadgeExtension`
      // 靠 `registerEditorExtension` 挂，属插件生命周期）→ 文档内高亮与 ×N 角标在真实库里不会自己出现，
      // 视图侧的"扫描 / 建索引 / 列出 / 对比 / 去重"仍可跑。这条缺口写进 docs/38，别当已通。
      ctx.views.register(
        "vault-changelog-doc-dup",
        (leaf) => new DocDupView(leaf as WorkspaceLeaf, host as never),
        "重复片段",
      );

      // M3-16：卡片工作台（视图本体 203.6KB，闭包 49 / 边际 16 文件 404KB）。01 侧栏的主入口之一。
      // **这批第一次给本模块开"笔记写面"**：卡片能新建/移动/拆条/删除，编号与自动整理还会成批改名。
      // 写面（`public.ts` 的 vault.read/create/createFolder/modify/rename/delete + fileManager.renameFile）
      // 是逐条照视图真实调用点开的，不是整包递 App；`vault.process`/`configDir`/`copy` 仍不开。
      // 宿主同时补了折叠集合三个方法（`sharedCollapsedSet`/`onCollapsedChanged`/`emitCollapsedChanged`，
      // 旧 main.ts:183-205）—— `onOpen` 里是无 `?.` 的硬调用，缺一个就整屏打不开。
      ctx.views.register(
        "vault-changelog-card-workspace",
        (leaf) => new CardWorkspaceView(leaf as WorkspaceLeaf, host as never),
        "卡片工作台",
      );

      // M3-17B：增量导出暂存区 + 收集箱。
      // 暂存区的宿主成员（`staging` / `exportHistory` / `recordExport` / `resolveLastExportTime`）
      // 在 `host/export.ts` 里照旧主类造真实现（导出记录独立文件、批次字段写笔记、日志回退解析），
      // 不是空壳：`onOpen` 里 `plugin.staging` 与 `plugin.resolveLastExportTime()` 都是无 `?.` 的硬调用。
      // 收集箱只吃 `settings` + `saveSettings`（写面 `vault.modify`/`delete` 已在 M3-16 门面里）。
      ctx.views.register(
        "vault-changelog-staging",
        (leaf) => new StagingView(leaf as WorkspaceLeaf, host as never),
        "增量导出",
      );
      ctx.views.register(
        "vault-changelog-capture-inbox",
        (leaf) => new CaptureInboxView(leaf as WorkspaceLeaf, host as never),
        "收集箱",
      );

      // M3-18：仓库仪表盘（01 第 22 件，01 收尾）。
      // 快照/缓存域的四个方法（dayKey / getCacheStats / pruneCache / recordCheckpoint）在 host/snapshot.ts
      // 照旧主类 snapshot=null 时的语义造降级实现；`events` / `exportHistory` / `store` 都已在前几批造真实例。
      // `changeSource` 仍为 null → 仪表盘主数据区停在合法空态，侧栏的月历 / 事件台账 / 导出历史 / 缓存徽标仍可动。
      ctx.views.register(
        "vault-changelog-dashboard",
        (leaf) => new ChangelogDashboardView(leaf as WorkspaceLeaf, host as never),
        "仓库仪表盘",
      );

      /**
       * M3-55：正文划线样式三档 + 「文档标记」视图正文的字号/默认行数。
       *
       * 这条在旧主类里是 `main.ts:1017` 的一句 `this.applyUnderlineStyle()` —— 一行调用，
       * 背后是三件事，本批之前**三件都没搬**：
       *   ① 三个设置键（`underlineStyle` / `underlineFontSize` / `underlineClampRows`）没进状态桶；
       *   ② `applyUnderlineStyle()` 本体没搬 → body 上没有任何 `vc-ul-style-*` / `vc-ul-rows-*` 类；
       *   ③ CSS 的档位规则（`body.vc-ul-style-* u` / `body.vc-ul-rows-N .vc-ul-text`）也没搬。
       * 结果：`underline-view.css` 里 `font-size: var(--vc-ul-font, …)` 一直吃回退值，
       * 行数永远 2、划线永远实线 —— 设置"存在"但改不动的典型。
       *
       * 调用时机照旧：模块加载完落一次即可（档位是全局的，不随视图切换变）。
       * 设置面板改这三项时的即时重放，随「01 设置区补面板」一起做（01 目前没有设置区）。
       */
      applyUnderlineStyle(host.settings);

      ctx.log(
        "模块壳就位 · 01 搬迁件 22/22（文档标记、同步块管理、频道、全局中枢、阅读日历、阅读画像、首页、书架、标签树、属性树、未完成笔记、变动面板、知识地图、变动浏览器、时光回廊、大纲按日期、高级搜索、重复片段、卡片工作台、增量导出、收集箱、仓库仪表盘）",
      );    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
