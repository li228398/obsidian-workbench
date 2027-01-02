// 插件入口（M1-2）
// 接线层：读盘 → 建注册表/仓库/视图表/数据源 → 装三个模块 → 挂设置页与命令 → 把库事件转成工作台事件。
// 不放业务逻辑；逻辑在 core/* 与 modules/*，这样 core 能单测、main 只负责连起来。

import { copyToClipboard } from "./core/ui/clipboard.ts";
import { MarkdownView, Notice, Plugin, TFile, TFolder, normalizePath } from "obsidian";
import type { TAbstractFile, View, ViewCreator, WorkspaceLeaf } from "obsidian";

import { SettingsRegistry } from "./core/settings/registry.ts";
import { SettingsStore } from "./core/settings/store.ts";
import { ModuleHost } from "./core/modules/host.ts";
import { MODULE_IDS, MODULE_LABEL, isModuleId } from "./core/modules/contract.ts";
import {
  allModulesEnabled,
  coreSettingsSection,
  disabledModules,
  readModuleSwitches,
  type ModuleSwitches,
} from "./core/modules/switches.ts";
import { ViewRegistry } from "./core/views/registrar.ts";
import { navCoverage, navIndex } from "./core/views/nav.ts";
import { pushRecent } from "./core/views/nav-state.ts";
import { ViewNavModal } from "./core/views/nav-modal.ts";
import { FunctionMenuModal } from "./core/views/function-menu-modal.ts";
import { mountViewSwitcherBar } from "./core/ui/view-switcher-bar.ts";
import { installReviewMarkerHooks, toggleReviewMarker } from "./core/review/review-marker.ts";
import { GovernanceCenterView, GOVERNANCE_VIEW_TYPE } from "./core/views/governance-center-view.ts";
import { OutlineStructureView, OUTLINE_STRUCTURE_VIEW_TYPE } from "./core/views/outline-structure-view.ts";
import { AdvancedSearchCenterView, ADVANCED_SEARCH_VIEW_TYPE } from "./core/views/advanced-search-center-view.ts";
import { resolveFusionTarget } from "./core/views/fusion-redirect.ts";
import { markSeasonForView } from "./core/tokens/season.ts";
import { buildNavCommandSpecs } from "./core/views/nav-commands.ts";
import { ReverseCreationView, REVERSE_CREATION_VIEW_TYPE } from "./core/views/reverse-creation-view.ts";
import { FullDiagnosticModal, runFullDiagnostic as runFullPass } from "./core/diagnostics/full-pass.ts";
import { DiagnosticReportModal, buildAuditText, collectStyleFacts } from "./core/diagnostics/switcher-audit.ts";
import { WordIndex } from "./core/data/word-index.ts";
import { installLegacyCommandBridge, installLegacyPluginAliases } from "./core/legacy-identity.ts";
import type { KnowledgeRuntimeFacade } from "./modules/knowledge/public.ts";
import { createChangelogModule, getLegacyChangelogHost } from "./modules/changelog/index.ts";
import type { ChangelogEditorPort } from "./modules/changelog/public.ts";
import type { KnowledgeEditorPort } from "./modules/knowledge/public.ts";
import { createChangelogAppPort } from "./modules/changelog/public.ts";
import { createOutlineModule } from "./modules/outline/index.ts";
import { createOutlineServices } from "./modules/outline/public.ts";
import { collectOutlineMirrorBookmarks } from "./modules/outline/bookmark-snapshot.ts";
import { readBookmarkPaths } from "./modules/changelog/ports/01/core/bookmark-source.ts";
import { FolderBookManagerModal } from "./modules/outline/ports/03/folder-book-manager-modal.ts";
import { EditorToolbarManager } from "./modules/outline/ports/03/editor-toolbar.ts";
import { ToolbarCustomizeModal } from "./modules/outline/ports/03/editor-toolbar-settings-ui.ts";
import { FloatingTocManager } from "./modules/outline/ports/03/floating-toc-view.ts";
import { HeadingTimeTagService } from "./modules/outline/ports/03/heading-time-tag.ts";
import { DocReplaceModal } from "./modules/outline/ports/03/doc-replace-modal.ts";
import { MultiFileReplaceModal } from "./modules/outline/multi-replace-modal.ts";
import { AuthorNormalizeModal } from "./modules/outline/author-normalize-modal.ts";
import { openEvolutionReport } from "./modules/outline/evolution-modal.ts";
import { OutlineDupCheckModal } from "./modules/outline/outline-dup-check-modal.ts";
import { QuickOutlineIndex, QuickOutlineSearchModal } from "./modules/outline/ports/03/quick-outline-search.ts";
import { openBookmarkBackupImport } from "./modules/outline/bookmark-backup-import.ts";
import { createKnowledgeModule } from "./modules/knowledge/index.ts";
import { createKnowledgeAppPort } from "./modules/knowledge/public.ts";
import { WorkbenchSettingTab } from "./settings-tab.ts";
import { probeLayout, isProbeActive, hostFrom } from "./design/layout-probe.ts";
import { toggleMobileSim, disposeMobileSim } from "./design/mobile-sim.ts";
import { initRuntimeLog, flushRuntimeLog, getRuntimeLog, logInfo } from "./core/log/runtime-log.ts";
import { flushAtomicWrites } from "./core/cache/atomic-write.ts";
import { collectCacheDiagnostics, formatCacheDiagnostics } from "./core/cache/diagnostics.ts";
import { flushSharedSearchCache } from "./core/search/searchIndexService.ts";
import { installLogCapture, uninstallLogCapture } from "./core/log/capture.ts";
import { openLogPanel } from "./core/log/log-panel.ts";
import { WelcomeGuideModal, WELCOME_SEEN_KEY } from "./core/ui/welcome-guide-modal.ts";
import {
  CHANGELOG_CACHE_LEGACY_DIRS,
  CHANGELOG_CACHE_LEGACY_EXCLUDE,
  CHANGELOG_CACHE_MODULE,
  LEGACY_STORAGE_DIR,
  changelogCacheDir,
  setChangelogCacheDir,
} from "./core/paths/changelog-cache.ts";
import { migrateChangelogCache, MIGRATION_LAYOUT_VERSION } from "./core/migrate/changelog-cache.ts";
import {
  CACHE_CLEAR_PROTECTED_NOTE,
  planCacheClear,
  runCacheClear,
  type CacheFsPort,
} from "./core/cache/clear.ts";
import {
  archiveLegacyRoot,
  deleteLegacyRoot,
  legacyArchiveStamp,
  scanLegacyRoot,
  type LegacyRootFs,
} from "./core/cache/legacy-root.ts";
import { readLegacySnapshots, type LegacyFsPort } from "./core/migrate/legacy-import.ts";
import { buildPlan, compose, verify, PLUGIN_LABEL } from "./core/migrate/plan.ts";
import { confirmModal } from "./core/ui/confirm.ts";
import { injectBundledFonts } from "./core/ui/font-loader.ts";
import { injectSeasonArt } from "./core/ui/season-art-loader.ts";

export default class WorkbenchPlugin extends Plugin {
  private registry!: SettingsRegistry;
  private store!: SettingsStore;
  private host!: ModuleHost;
  private wordIndex!: WordIndex;
  /** 快速大纲搜索的轻量内存索引：首次打开模态时构建，切文件/改名/删除自动失效。 */
  private quickOutlineIndex: QuickOutlineIndex | null = null;
  private readonly views = new ViewRegistry();
  private loadMs: Array<{ id: string; ms: number }> = [];
  /** 启动阶段时间戳（2026-12-21 · C-01）：写进 runtime log 便于真机回归对比 */
  private bootMarks: Record<string, number> = {};
  private disposeLegacyBridge: (() => void) | null = null;
  private disposeLegacyAliases: (() => void) | null = null;
  private disposeLegacyAliasesOutline: (() => void) | null = null;
  private knowledgeRuntime: KnowledgeRuntimeFacade | null = null;
  /** 03 大纲服务门面：供旧插件 id 点查「是否已启用」（与 02 别名同规格） */
  private outlineRuntime: unknown = null;
  /** P2：装配根读一次的模块开关；决定建不建模块，不随设置页即时变化（要重载插件） */
  private switches: ModuleSwitches = allModulesEnabled();

  /** 2026-12-26：打开「文档整理卡」模态（内容总结 / 关键词 / 评分 / 整理记录 / 文档名优化）。 */
  private async openNoteFlow(file: TFile): Promise<void> {
    try {
      const { NoteFlowModal } = await import("./modules/changelog/ports/01/ui/note-flow-modal.ts");
      const raw = this.store?.getState<unknown>("changelog", "changelog.km-tag-roots", ["关键词"]);
      const roots = Array.isArray(raw) && raw.length ? raw.map(String) : ["关键词"];
      const rawLimit = this.store?.get<number>("changelog", "note-flow-keyword-limit");
      const limit = Number(rawLimit);
      const keywordLimit = Number.isFinite(limit) ? Math.min(30, Math.max(1, Math.floor(limit))) : 8;
      new NoteFlowModal(this.app, file, roots, keywordLimit).open();
    } catch (e) {
      new Notice(`打开文档整理卡失败：${String(e)}`);
    }
  }

  async onload(): Promise<void> {
    this.bootMarks = { t0: Date.now() };
    // 导航表与 51 个旧 id 必须严丝合缝：缺一条就是将来"某个视图在导航里找不到"
    const coverage = navCoverage();
    if (coverage.missing.length || coverage.duplicated.length || coverage.unknown.length) {
      throw new Error(
        `视图导航表对不上：缺 ${coverage.missing.join(", ") || "无"}｜重复 ${coverage.duplicated.join(", ") || "无"}｜未知 ${coverage.unknown.join(", ") || "无"}`,
      );
    }

    // 日志最先接上：之后 onload 里任何一步报错都要能落到同一份日志里（否则等于没日志）。
    await initRuntimeLog(this.logEnv());
    installLogCapture(this.manifest.id);

    // v2.6：高亮块外部 App → Obsidian 反向创作中心深链
    // 用法：obsidian://workbench?action=open-reverse-creation&vault=<库名>
    // 只识别明确 action，未知参数直接忽略，不打扰其它流程。
    try {
      this.registerObsidianProtocolHandler("workbench", (params) => {
        const action = String((params as Record<string, string> | undefined)?.action || "");
        if (action === "open-reverse-creation") {
          void this.openView(REVERSE_CREATION_VIEW_TYPE);
        }
      });
    } catch (e) {
      console.warn("[Workbench] 注册 workbench 协议入口失败", e);
    }

    // 样式兜底仅开发构建启用：生产包已由 Obsidian 加载插件根 styles.css，
    // 再读 1.4MB 并注入一份会重复解析/占内存（2026-12-21 · C-01）。
    if (process.env.WB_DEV_STYLES === "1") {
      await this.installRuntimeStyles();
    }

    // 字体层 P0（批一打磨）：自带子集宋体/等宽（~1.08MB）经 getResourcePath 注入
    // @font-face；失败不拦启动，字体栈尾部有系统回退（nav.css --wb-f-*）。
    try {
      const fontsStyle = injectBundledFonts(this.app, this.manifest);
      if (fontsStyle) this.register(() => fontsStyle.remove());
    } catch (e) {
      console.warn("[Workbench] 字体注入失败，走系统回退栈", e);
    }

    // 五季背景素材（设计基线 §5.1）：同走 getResourcePath，写 :root --wb-season-art-*；
    // 素材缺失时变量不注入 → 样式回退 none，只剩中性纸面，不拦启动。
    try {
      const artStyle = injectSeasonArt(this.app, this.manifest);
      if (artStyle) this.register(() => artStyle.remove());
    } catch (e) {
      console.warn("[Workbench] 五季背景素材注入失败，只用中性纸面", e);
    }

    // M3-60：01/02 里硬编码的 `${对方插件 id}:${命令}` 跳转，合一后前缀失效（点了一点反应都没有）。
    // 这里只重写前缀，命令本体与"是否安装"的判断都不碰；三个模块注册命令之前装好即可。
    this.disposeLegacyBridge = installLegacyCommandBridge(this.app, this.manifest.id);

    // 验收标记工具（诊断）的跨模块 window 事件与清理统一挂插件生命周期：卸载即摘监听、
    // 关面板，避免重载后旧模块实例仍响应 wb-review-toggle / wb-review-add-marks（2026-12-30 审查修复）。
    installReviewMarkerHooks(
      (target, type, handler) =>
        this.registerDomEvent(target as Window, type as keyof WindowEventMap, handler as never),
      (fn) => this.register(fn),
    );

    // P2：开关要先于"建模块"知道。这里直接读一次盘（模块都还没建，store 也还不存在；
    // 用 store 判定会绕成鸡生蛋：store 的默认值来自各模块的 settingsSection）。
    const rawSettings = await this.loadData();
    this.switches = readModuleSwitches(rawSettings);

    // 01 缓存根必须在任何模块取路径之前定下来（M3-44），随后完成一次性搬迁。
    // 模块关掉就不搬：不留没人读的目录，重开时自动补搬。
    if (this.switches.changelog) await this.initChangelogCache();

    this.bootMarks.migrated = Date.now();
    this.registry = new SettingsRegistry();
    // core 设置区（P2）：模块开关自己也得有地方按，且必须排在模块区之前（左侧导航第一项）
    this.registry.register(coreSettingsSection());
    const wordIndex = new WordIndex(this.app);
    this.wordIndex = wordIndex;

    this.host = new ModuleHost({
      settings: {
        get: (moduleId, key) => this.store.get(moduleId, key),
        has: (moduleId, key) => this.store.has(moduleId, key),
        module: (moduleId) => this.store.module(moduleId),
        set: (moduleId, key, value) => this.store.set(moduleId, key, value),
        getState: (moduleId, key, fallback) => this.store.getState(moduleId, key, fallback),
        setState: (moduleId, key, value) => this.store.setState(moduleId, key, value),
      },
      views: this.views,
      data: { wordIndex },
      navigate: {
        openAt: (path, line) => this.openAt(path, line),
        openView: (viewId, opts) => this.openView(viewId, opts),
      },
      log: (message) => console.log(`[workbench] ${message}`),
    });

    // v2.3：镜像附加数据源（03 大纲收藏 / Obsidian 原生文件书签）。03 关闭时仍导出喜欢文档与全库概况。
    let outlineMirrorSource: (() => ReturnType<typeof collectOutlineMirrorBookmarks>) | null = null;
    // P2：三个模块都"按开关建"。关掉的模块不建 → 它的 settingsSection、视图、命令、
    // 缓存加载全部不发生；它的设置与数据仍原样留在 data.json 里（store 整份写回）。
    // 01 的门面也是装配根造的：模块自己永远看不到 App
    // M3-48：编辑器侧注册通道一并在装配根实现（registerEditorExtension / addStatusBarItem 是 Plugin 生命周期 API）
    if (this.switches.changelog) {
      const changelogEditor: ChangelogEditorPort = {
        registerExtension: (extension) => this.registerEditorExtension(extension as never),
        onEditorChange: (callback) => {
          this.registerEvent(
            this.app.workspace.on("editor-change", (editor, info) => {
              const file = (info as { file?: TFile } | undefined)?.file;
              const cmView = (editor as unknown as { cm?: unknown }).cm;
              if (file && cmView) callback(file.path, cmView);
            }),
          );
        },
        onActiveLeafChange: (callback) => {
          this.registerEvent(this.app.workspace.on("active-leaf-change", () => callback()));
        },
        addStatusBarItem: () => this.addStatusBarItem(),
        // M3-50：命令也走这条通道（`editorCallback` 的 editor 由 Obsidian 触发时传入，
        // 模块始终不持有编辑器句柄）。
        registerCommand: (command) => {
          this.addCommand(command as never);
        },
        // M3-51：阅读模式渲染（`registerBlockRefReading` 内部就是调它）
        registerMarkdownPostProcessor: (callback) => {
          this.registerMarkdownPostProcessor(callback as never);
        },
        // M3-54：编辑器建议（自动补全）。缺这条时实例在、输入时什么都不弹，且不报错
        registerEditorSuggest: (suggest) => {
          this.registerEditorSuggest(suggest as never);
        },
      };
      this.host.register(
        createChangelogModule({
          appPort: createChangelogAppPort(this.app),
          editor: changelogEditor,
          manifest: { id: this.manifest.id, version: this.manifest.version, dir: this.manifest.dir },
        }),
      );
    }

    // 装配根的活：造好 03 那套服务（要 App），再把"造好的服务"交给模块 —— 模块自己永远看不到 App
    // M3-53：五个 CM6 扩展同样要走 Plugin 生命周期，编辑器通道在这里造好递进去
    if (this.switches.outline) {
      const outlineServices = createOutlineServices(this.app, this.manifest, {
        registerEditorExtension: (extension) => {
          this.registerEditorExtension(extension as never);
        },
        // 迁移 P0：03 命令端口（视图打开 / 后续编辑器动作），与 01 同一 Plugin 生命周期出口
        registerCommand: (command) => {
          this.addCommand(command as never);
        },
      }, {
        // 迁移 P1b：书库管理是 Obsidian Modal，必须用装配根的真 App 打开
        openFolderBookManager: (folderBookStore) => {
          new FolderBookManagerModal(this.app, folderBookStore).open();
        },
        // Obsidian Modal 构造依赖 app.scope，只读 App 门面会报 pushScope 未定义，必须走真 App
        openDocReplaceModal: (filePath, exclusions) => {
          new DocReplaceModal(this.app, filePath, exclusions).open();
        },
        openMultiReplaceModal: (exclusions) => {
          new MultiFileReplaceModal(this.app, exclusions).open();
        },
        openAuthorNormalizeModal: () => {
          new AuthorNormalizeModal(this.app).open();
        },
        openEvolutionReport: (filePath) => {
          const file = this.app.vault.getAbstractFileByPath(filePath);
          if (file instanceof TFile) void openEvolutionReport(this.app, file);
          else new Notice("找不到当前笔记。");
        },
        openOutlineDupCheckModal: (filePath) => {
          new OutlineDupCheckModal(this.app, filePath).open();
        },
        // 2026-12-27：大纲收藏 JSON 备份回导（文件选择 + 真 App 定位标题 + 预览模态）
        openBookmarkBackupImport: (store, headingIndex) => {
          openBookmarkBackupImport({ app: this.app, store, headingIndex });
        },
        // 迁移 P2-1：编辑工具栏依赖真 workspace/commands；设置面由模块经 host 提供。
        // 模块卸载（开关 outline）时 offref + destroyAll，避免切标签后被事件重新挂回。
        startEditorToolbar: (toolbarHost) => {
          const openCustomizer = (): void => {
            new ToolbarCustomizeModal(this.app, toolbarHost, () => manager.scheduleRefresh()).open();
          };
          const manager = new EditorToolbarManager({
            app: this.app,
            ...toolbarHost,
            onCustomize: openCustomizer,
          });
          const refresh = (): void => manager.scheduleRefresh();
          // 启动时 layout 可能未就绪：scheduleRefresh 自带 200/600/1500ms 补试；
          // 之后切标签靠 active-leaf-change。本仓类型未声明 layout-ready，不强行挂。
          const leafRef = this.app.workspace.on("active-leaf-change", refresh);
          manager.scheduleRefresh();
          return {
            refresh,
            toggle: () => manager.toggleCollapsed(),
            customize: openCustomizer,
            destroy: () => {
              this.app.workspace.offref(leafRef);
              manager.destroyAll();
            },
          };
        },
        // 迁移 P2-2：悬浮大纲。timeTags 依赖真 App，在装配根构造；workspace 事件与
        // 卸载清理与工具栏同口径。章节评分 / 规范化 / 章节导出 / 时间弹窗等可选动作本批
        // 不注入，浮层按 host 缺省自行降级，不保留点了无响应的入口。
        startFloatingToc: (ftocHost) => {
          const timeTags = new HeadingTimeTagService({
            app: this.app,
            bookmarkStore: ftocHost.bookmarkStore,
          });
          // 搬迁件 host 是完整旧主类接口；合一仅提供主链路必需成员，其余可选动作缺省。
          const manager = new FloatingTocManager({
            app: this.app,
            ...ftocHost,
            timeTags,
          } as never);
          const activeMdView = (): MarkdownView | null =>
            this.app.workspace.getActiveViewOfType(MarkdownView);
          // 默认关闭：未开启时不创建任何浮层实例（也避免冒烟/低端库无谓建 DOM）。
          // 开启后切标签/开文件才 sweep 失效视图并给当前视图挂载。
          const syncToActive = (): void => {
            if (!ftocHost.settings.floatingTocEnabled) return;
            manager.sweep();
            manager.attach(activeMdView());
          };
          const leafRef = this.app.workspace.on("active-leaf-change", syncToActive);
          // Quick Switcher / 站内链接切同一 leaf 不触发 active-leaf-change，靠 file-open 补挂。
          const fileOpenRef = this.app.workspace.on("file-open", syncToActive);
          this.app.workspace.onLayoutReady(syncToActive);
          return {
            refresh: () => manager.refreshAll(),
            toggle: async () => {
              const next = !ftocHost.settings.floatingTocEnabled;
              ftocHost.settings.floatingTocEnabled = next;
              await ftocHost.saveSettings();
              const view = activeMdView();
              if (next) {
                manager.attach(view);
                manager.refreshAll();
                new Notice(
                  view
                    ? "悬浮大纲已开启（移动端为编辑区顶部横条，点按展开抽屉）"
                    : "悬浮大纲已开启（打开 Markdown 笔记后出现）",
                );
              } else {
                // 关闭即销毁全部视图上的浮层实例与 DOM；下次开启重新 attach，状态从设置恢复。
                manager.destroyAll();
                new Notice("悬浮大纲已关闭（可再用本命令开启）");
              }
            },
            destroy: () => {
              this.app.workspace.offref(leafRef);
              this.app.workspace.offref(fileOpenRef);
              manager.destroyAll();
            },
          };
        },
        // 全库字数概览卡（大纲看板内）复用同一份字数索引，不另建
        wordIndex,
      });
      // 收藏库必须先读盘：它的 load() 不发通知，晚读会让打开的面板一直停在空收藏夹
      await outlineServices.ready();
      outlineMirrorSource = () => collectOutlineMirrorBookmarks(outlineServices.bookmarkStore.getRoot());
      this.host.register(createOutlineModule(outlineServices));
      // M3-61 同规格：01 判断「大纲插件装没装」是点查旧 id；合一后该键不存在 → 联动分区误报「去安装」。
      // 别名只对点查生效；facade 懒取，服务未就绪时读到 null 仍视为未启用。
      this.outlineRuntime = outlineServices;
      this.disposeLegacyAliasesOutline = installLegacyPluginAliases(
        this.app,
        ["heading-duplicate-detector"],
        { facade: () => this.outlineRuntime, manifest: this.manifest },
      );
    }

    // 02 的门面与 manifest 同样是装配根造好再交：模块自己看不到 App、也不碰 manifest
    // M3-52：渲染管线要走 Plugin 生命周期注册，故照 01 先例单开一条编辑器通道
    if (this.switches.knowledge) {
      const knowledgeEditor: KnowledgeEditorPort = {
        registerMarkdownPostProcessor: (callback) => {
          this.registerMarkdownPostProcessor(callback as never);
        },
        registerEvent: (ref) => {
          this.registerEvent(ref as never);
        },
        // M3-60：02 的 50 条命令此前一条都没注册（shim 只留了纯数据目录）。
        // 命令也走这条通道 —— 模块不持有 Plugin 本体，只拿"注册这个动作"。
        registerCommand: (command) => {
          this.addCommand(command as never);
        },
      };
      this.host.register(
        createKnowledgeModule({
          appPort: createKnowledgeAppPort(this.app),
          manifest: this.manifest,
          editor: knowledgeEditor,
          // v2.3：镜像的「喜欢与大纲」数据源。文档喜欢＝Obsidian 原生文件书签（权威源，不另建收藏）；
          // 大纲收藏直接投影 03 的 bookmarkStore；md 备份状态来自统一设置。
          mirrorSources: {
            favoriteDocPaths: () => readBookmarkPaths(this.app),
            outlineBookmarks: () => (outlineMirrorSource ? outlineMirrorSource() : []),
            outlineBackup: () => {
              const enabled =
                this.store?.get("outline", "bookmark-backup-enabled") !== false;
              const rawPath = this.store?.get("outline", "bookmark-backup-path");
              const path = String(rawPath ?? "") || "大纲收藏备份.md";
              let exists = false;
              try {
                exists = !!this.app.vault.getAbstractFileByPath(path);
              } catch {
                exists = false;
              }
              return { enabled, path, exists };
            },
          },
          // M3-61：02 宿主建好后交一份运行期面出来，供下面的"旧插件安装态"别名使用
          onRuntime: (runtime) => {
            this.knowledgeRuntime = runtime;
          },
        }),
      );
    }

    // M3-61：01 判断"高亮块插件装没装"是点查 `app.plugins.plugins['obsidian-highlight-blocks']`，
    // 合一后这个键永远不存在 → 首页把已安装显示成未装、卡片全走"去安装"。
    // 别名只对**点查**生效（枚举仍只有真实插件，避免重复卸载）；facade 懒取，02 未 onload 时读到 null。
    if (this.switches.knowledge) {
      this.disposeLegacyAliases = installLegacyPluginAliases(this.app, ["obsidian-highlight-blocks"], {
        facade: () => this.knowledgeRuntime,
        manifest: this.manifest,
      });
    }

    // 关掉的模块本来就不该注册 —— 只校验"开着的必须齐"
    const missing = MODULE_IDS.filter(
      (id) => this.switches[id] && !this.host.registeredIds().includes(id),
    );
    if (missing.length) throw new Error(`模块未注册：${missing.join(", ")}`);

    const sections = this.host.sections();
    for (const section of sections) this.registry.register(section);

    this.store = new SettingsStore(rawSettings, this.registry.list(), async (data) => {
      await this.saveData(data);
    });

    this.loadMs = (await this.host.load()).map((r) => ({ id: r.id, ms: r.ms }));
    this.bootMarks.modulesLoaded = Date.now();
    logInfo(
      `启动阶段：runtime+css ${this.bootMarks.migrated - this.bootMarks.t0}ms（含迁移门控），模块加载 ${this.bootMarks.modulesLoaded - this.bootMarks.migrated}ms` +
        (this.loadMs.length ? `（${this.loadMs.map((m) => `${m.id} ${m.ms}ms`).join(" / ")}）` : ""),
    );

    // 融合 5（2026-12-17）：治理中心 —— 跨模块汇聚 质量体检 / 重复治理 / 回收站 三档模式。
    // 7 个旧视图的注册仍在各自模块（保留兼容与旧命令直达）；这里只按旧 viewId 取 factory 内嵌，
    // 某个模块被关闭时对应旧视图取不到，页签给降级提示而不整屏崩。
    this.views.register(
      GOVERNANCE_VIEW_TYPE,
      (leaf) =>
        new GovernanceCenterView(leaf as WorkspaceLeaf, {
          createById: (viewId) => {
            const hit = this.views.entries().find((entry) => entry.id === viewId);
            if (!hit) return null;
            return hit.factory(leaf) as never;
          },
        }),
      "体检中心",
    );

    // 2026-12-18：大纲结构工作台 —— 侧边栏视图，跟随当前文档的大纲树（编号 + 字数 + 拖拽排序 + 批量升降级 + 简单拆分/移动）。
    this.views.register(
      OUTLINE_STRUCTURE_VIEW_TYPE,
      (leaf) => new OutlineStructureView(leaf as WorkspaceLeaf),
      "大纲结构工作台",
    );

    // 融合 6（2026-12-17）/ P1-9（2026-12-22）：高级搜索中心 —— 全库搜索（外壳快速搜索 + 按需高级语法）+ 灯塔聚焦
    this.views.register(
      ADVANCED_SEARCH_VIEW_TYPE,
      (leaf) =>
        new AdvancedSearchCenterView(leaf as WorkspaceLeaf, {
          createById: (viewId) => {
            const hit = this.views.entries().find((entry) => entry.id === viewId);
            if (!hit) return null;
            return hit.factory(leaf) as never;
          },
        }),
      "高级搜索",
    );

    // P9-3（2026-12-17）：反向创作中心 v1 —— 素材块收纳 + Diff 去重 + 产出模板（数据落插件目录独立 JSON）
    this.views.register(
      REVERSE_CREATION_VIEW_TYPE,
      (leaf) =>
        new ReverseCreationView(leaf as WorkspaceLeaf, {
          dataPath: `${this.app.vault.configDir}/plugins/${this.manifest.id}/data/reverse-creation.json`,
        }),
      "反向创作",
    );

    // 模块注册完，一次性交给 Obsidian；id 已由 ViewRegistry 守住，这里不再判
    // P3：视图创建后自动挂「视图切换条」（01/03；02 的 React 头另有桥，先不挂）
    for (const entry of this.views.entries()) {
      this.registerView(
        entry.id,
        ((leaf: WorkspaceLeaf) => {
          const view = entry.factory(leaf) as unknown as View;
          // P0-1 / 风格统一（2026-12-19）：全部视图统一在注册入口按「一级模块固定季节」挂 data-season
          // （changelog→春夏长夏 / knowledge→秋 / outline→冬，见 core/tokens/season.ts），不再随月份漂移；
          // 季节令牌（含旧视图的强调色槽）随根节点继承。已自挂的新视图（编年史/检索台）重复调用幂等。
          try {
            if (view.containerEl) markSeasonForView(view.containerEl, entry.id);
          } catch {
            /* 极端替身环境无 containerEl，忽略 */
          }
          this.attachSwitcherBar(view, entry.id);
          return view;
        }) as unknown as ViewCreator,
      );
    }

    // 兜底：部分视图（尤其 01/03 自绘壳）会在 onOpen 返回后异步清空 contentEl，
    // 把 onOpen 里插的切换条一起抹掉。布局一就绪就按真实叶子再挂一遍，并在布局变化时补位。
    this.app.workspace.onLayoutReady(() => {
      this.bootMarks.layoutReady = Date.now();
      logInfo(
        `启动阶段：onload→layoutReady ${this.bootMarks.layoutReady - this.bootMarks.t0}ms（迁移 ${this.bootMarks.migrated - this.bootMarks.t0}ms / 模块 ${this.bootMarks.modulesLoaded - this.bootMarks.migrated}ms / 注册→布局 ${this.bootMarks.layoutReady - this.bootMarks.modulesLoaded}ms）`,
      );
      this.mountAllSwitcherBars();
      void this.maybeRunDiagnosticFromSentinel();
      // A0-3c：空白页兜底首页（Homepage 式，一次性）——启动落点没有任何笔记打开时自动
      // 开首页当落点。只兜启动这一下，不监听/不劫持之后手动新建的空白页（用户要求
      // 「有首页时依然可以打开新空白页」）。替身环境缺 workspace 查询 API 时静默跳过。
      try {
        const hasDoc = this.app.workspace.getLeavesOfType("markdown").length > 0;
        const activeEmpty = !this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!hasDoc && activeEmpty) void this.openView("vault-changelog-home").catch(() => {});
      } catch {
        /* smoke 替身等环境没有完整 workspace API，忽略 */
      }
    });
    this.registerEvent(this.app.workspace.on("layout-change", () => this.mountAllSwitcherBars()));

    // P4-3：文件/文件夹右键统一补一个工作台入口（与 ribbon、命令面板同源，打开功能菜单）
    this.registerEvent(
      (this.app.workspace as unknown as { on: (name: string, cb: (menu: any, file?: unknown) => void) => unknown }).on(
        "file-menu",
        (
          menu: { addItem?: (cb: (item: { setTitle(t: string): unknown; setIcon(i: string): unknown; onClick(fn: () => void): unknown }) => unknown) => unknown },
          file?: unknown,
        ) => {
          menu?.addItem?.((item) => {
            item.setTitle("工作台：功能菜单");
            item.setIcon("layout-grid");
            item.onClick(() => this.openFunctionMenu());
          });
          // 恢复原生文件/文件夹右键、移动端长按菜单里的「新建编号笔记 / 文件夹」入口。
          // 落点取被点击的文件夹；点文件则取它的父文件夹，不再要求先打开某篇笔记。
          const targetFolder =
            file instanceof TFolder ? file.path : file instanceof TFile ? file.parent?.path ?? "" : null;
          if (targetFolder !== null) {
            const addNumberedCreate = (
              isFile: boolean,
              title: string,
              icon: string,
              modalTitle: string,
            ): void => {
              menu?.addItem?.((item) => {
                item.setTitle(title);
                item.setIcon(icon);
                item.onClick(() => {
                  void (async () => {
                    const host = getLegacyChangelogHost();
                    if (!host) {
                      new Notice("工作台尚未就绪，请稍后重试。");
                      return;
                    }
                    try {
                      const { createNumberedChild, confirmCascadeSteps } = await import(
                        "./modules/changelog/ports/01/commands/auto-organize.ts"
                      );
                      const { promptNewNumbered } = await import(
                        "./modules/changelog/ports/01/ui/new-numbered-modal.ts"
                      );
                      const plugin = host as unknown as Parameters<typeof createNumberedChild>[0];
                      const numberingConfig = host.settings.autoOrganize?.numbering;
                      if (!numberingConfig) {
                        new Notice("编号设置尚未加载，请稍后重试。");
                        return;
                      }
                      const titleInput = await promptNewNumbered(this.app, {
                        title: modalTitle,
                        placeholder: "输入标题（不要填编号）",
                      });
                      if (titleInput === null) return;
                      const res = await createNumberedChild(
                        plugin,
                        targetFolder,
                        host.settings.autoOrganize?.numbering ?? numberingConfig,
                        isFile,
                        titleInput,
                        (steps) => confirmCascadeSteps(plugin, steps),
                      );
                      if (!res.ok) {
                        new Notice(res.reason ?? "已取消。");
                        return;
                      }
                      new Notice(isFile ? `已新建编号笔记：${res.path}` : `已新建编号文件夹：${res.path}`);
                    } catch (e) {
                      new Notice(`新建编号项失败：${e instanceof Error ? e.message : String(e)}`);
                    }
                  })();
                });
              });
            };
            addNumberedCreate(true, "在此新建编号笔记…", "list-ordered", "新建编号笔记");
            addNumberedCreate(false, "在此新建编号文件夹…", "folder-plus", "新建编号文件夹");
          }
          if (!(file instanceof TFile) || file.extension !== "md") return;
          const openThenRun = (commandId: string): void => {
            void (async () => {
              try {
                const leaf = this.app.workspace.getLeaf(false);
                await leaf.openFile(file);
              } catch {
                /* 无活动叶子时命令会自行提示，继续尝试执行 */
              }
              (this.app as unknown as { commands?: { executeCommandById?: (id: string) => boolean } }).commands?.executeCommandById?.(
                `obsidian-workbench:${commandId}`,
              );
            })();
          };
          menu?.addItem?.((item) => {
            item.setTitle("工作台：拆分 / 合并 / 移动笔记");
            item.setIcon("git-branch");
            item.onClick(() => openThenRun("split-merge-note"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("工作台：检查本篇重复标题");
            item.setIcon("copy-check");
            item.onClick(() => openThenRun("check-current-file-duplicates"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("编辑笔记属性（阅读状态 / 评分 / 进度）");
            item.setIcon("pencil");
            item.onClick(() => {
              void import("./modules/changelog/ports/01/ui/note-properties-modal.ts")
                .then(({ NotePropertiesModal }) => new NotePropertiesModal(this.app, file).open())
                .catch((e: unknown) => new Notice(`打开属性面板失败：${String(e)}`));
            });
          });
          menu?.addItem?.((item) => {
            item.setTitle("文档整理卡（内容总结 / 关键词 / 评分 / 重命名）");
            item.setIcon("file-pen");
            item.onClick(() => void this.openNoteFlow(file));
          });
          for (const status of ["在读", "已读"] as const) {
            menu?.addItem?.((item) => {
              item.setTitle(`标记为${status}`);
              item.setIcon(status === "在读" ? "book-open" : "check-check");
              item.onClick(() => {
                void import("./modules/changelog/ports/01/reading-status.ts")
                  .then(({ setReadingStatus }) => setReadingStatus(this.app, file, status, { notifyOnFail: false }))
                  .then(() => new Notice(`已标记为「${status}」`))
                  .catch((e: unknown) => new Notice(`标记失败：${String(e)}`));
              });
            });
          }
        },
      ) as never,
    );

    // P4-3：编辑器右键补齐大纲常用动作（复用已注册命令，与命令面板同源）
    this.registerEvent(
      (this.app.workspace as unknown as { on: (name: string, cb: (menu: any) => void) => unknown }).on(
        "editor-menu",
        (menu: { addItem?: (cb: (item: { setTitle(t: string): unknown; setIcon(i: string): unknown; onClick(fn: () => void): unknown }) => unknown) => unknown; addSeparator?: () => unknown }) => {
          const run = (id: string): void => {
            (this.app as unknown as { commands?: { executeCommandById?: (id: string) => boolean } }).commands?.executeCommandById?.(
              `obsidian-workbench:${id}`,
            );
          };
          menu?.addSeparator?.();
          menu?.addItem?.((item) => {
            item.setTitle("大纲：插入 / 更新目录");
            item.setIcon("list");
            item.onClick(() => run("insert-outline-toc"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：删除目录");
            item.setIcon("list-x");
            item.onClick(() => run("remove-outline-toc"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：导出当前章节为新笔记");
            item.setIcon("file-output");
            item.onClick(() => run("export-section"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：插入阅读路标");
            item.setIcon("flag");
            item.onClick(() => run("insert-reading-waypoint"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：收藏 / 取消收藏当前标题");
            item.setIcon("bookmark");
            item.onClick(() => run("toggle-heading-bookmark"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：忽略当前标题（不再标记重复）");
            item.setIcon("circle-slash");
            item.onClick(() => run("ignore-heading-at-cursor"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("大纲：检查当前文件重复标题");
            item.setIcon("copy-check");
            item.onClick(() => run("check-current-file-duplicates"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("工作台：拆分 / 合并 / 移动笔记");
            item.setIcon("git-branch");
            item.onClick(() => run("split-merge-note"));
          });
          menu?.addItem?.((item) => {
            item.setTitle("工作台：功能菜单");
            item.setIcon("layout-grid");
            item.onClick(() => this.openFunctionMenu());
          });
        },
      ) as never,
    );

    this.addSettingTab(new WorkbenchSettingTab(this.app, this, this.registry, this.store, this.host));

    this.bindVaultEvents();

    this.addCommand({
      id: "open-function-menu",
      name: "功能菜单（全部视图与模态入口）",
      callback: () => this.openFunctionMenu(),
    });

    // P4-1：03 快速启动菜单旧命令名 → 功能菜单（入口统一，旧热键习惯可直接改绑到这条）
    this.addCommand({
      id: "open-launcher-menu",
      name: "打开快速启动菜单（同功能菜单）",
      callback: () => this.openFunctionMenu(),
    });

    // P4-1：03 大纲工具箱旧命令名 → 功能菜单（同一入口，不再保留两套导航）
    this.addCommand({
      id: "open-toolbox",
      name: "打开功能导航（大纲工具箱 · 同功能菜单）",
      callback: () => this.openFunctionMenu(),
    });

    if (this.switches.outline) {
      this.addCommand({
        id: "quick-outline-search",
        name: "快速搜索大纲（全库即时）",
        callback: () => this.openQuickOutlineSearch(),
      });
    }

    this.addCommand({
      id: "open-history-panel",
      name: "打开当前文档的历史版本面板",
      callback: () => window.dispatchEvent(new CustomEvent("wb-history-open")),
    });

    this.addCommand({
      id: "workbench-review-marker",
      name: "验收标记（点击界面元素记录问题并导出报告）",
      callback: () => toggleReviewMarker(),
    });

    this.addCommand({
      id: "workbench-note-flow",
      name: "文档整理卡（内容总结 / 关键词 / 评分 / 重命名）",
      callback: () => {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
          new Notice("请先打开一篇 Markdown 笔记再整理");
          return;
        }
        void this.openNoteFlow(file);
      },
    });

    this.addCommand({
      id: "diagnose-view-switcher",
      name: "诊断视图切换条（已开视图是否都挂上）",
      callback: () => void this.diagnoseViewSwitcher(),
    });

    this.addCommand({
      id: "workbench-full-diagnostic",
      name: "全量体检（逐个打开视图，约 1 分钟）",
      callback: () => void this.runFullDiagnostic(),
    });

    this.addCommand({
      id: "workbench-self-check",
      name: "状态自检（模块 / 视图 / 设置区 / 事件订阅）",
      callback: () => this.showSelfCheck(),
    });

    this.addCommand({
      id: "workbench-open-word-count",
      name: "打开：大纲看板（全库字数概览已并入）",
      callback: () => void this.openView("outline-board-view"),
    });

    this.addCommand({
      id: "workbench-open-continuous-scroll",
      name: "打开：变动长卷（仓库变动 · M2）",
      callback: () => void this.openView("workbench-changelog-continuous-scroll"),
    });

    this.addCommand({
      id: "workbench-open-chronicle",
      name: "打开：编年史（知识生长史）",
      callback: () => void this.openView("workbench-changelog-chronicle"),
    });

    this.addCommand({
      id: "workbench-open-search-console",
      name: "打开：检索台（统一检索）",
      callback: () => void this.openView("workbench-changelog-search-console"),
    });

    this.addCommand({
      id: "workbench-open-governance",
      name: "打开：体检中心（体检总览 / 重复大纲 / 回收站）",
      callback: () => void this.openView(GOVERNANCE_VIEW_TYPE),
    });

    // 2026-12-18：重复大纲直达命令 —— 用户按「重复大纲」搜命令时能唯一命中
    this.addCommand({
      id: "workbench-open-duplicate-outline",
      name: "打开：重复大纲（体检中心 › 重复治理）",
      callback: () => void this.openView(GOVERNANCE_VIEW_TYPE, { tab: "dup:headings" }),
    });

    this.addCommand({
      id: "workbench-open-advanced-search",
      name: "打开：高级搜索（全库搜索 / 灯塔聚焦）",
      callback: () => void this.openView(ADVANCED_SEARCH_VIEW_TYPE),
    });

    // P4-2（2026-12-17）：原生命令面板兜底入口 —— 导航表每个已注册视图一条「视图导航：…」命令
    for (const spec of buildNavCommandSpecs(undefined, (vid) => this.views.has(vid))) {
      this.addCommand({
        id: spec.id,
        name: spec.name,
        callback: () => void this.openView(spec.viewId),
      });
    }

    this.addCommand({
      id: "workbench-open-reverse-creation",
      name: "打开：反向创作（素材块收纳 / Diff 去重 / 产出模板）",
      callback: () => void this.openView(REVERSE_CREATION_VIEW_TYPE),
    });

    this.addCommand({
      id: "workbench-view-nav",
      name: "视图导航（三模块 / 分组 / 模态页面）",
      callback: () => this.openViewNav(),
    });

    // 工作台：随机漫游（笔记）——旧 01 的 roam-random-note 合并后缺失，补一条统一入口给命令面板与 ribbon。
    this.addCommand({
      id: "workbench-random-note",
      name: "随机漫游（笔记）：打开一篇随机笔记",
      callback: () => void this.openRandomNote(),
    });

    // 日志面板（B2 三合一后的唯一入口）：级别 + 日期范围 + 复制，数据落在 cache/logs/runtime.json
    this.addCommand({
      id: "workbench-open-log",
      name: "打开：错误与运行日志",
      callback: () => openLogPanel(this.app),
    });

    // 布局自检（B1）：独立开发工具，命令 / ribbon 两处触发，第三处挂统一头部（P3）。
    // 只读 DOM 与写自己的快照文件，不碰任何业务视图。
    this.addCommand({
      id: "workbench-probe-layout",
      name: "布局自检（线框标注当前视图并记录实测值）",
      callback: () => void this.runProbe(),
    });
    const probeRibbon = this.addRibbonIcon("ruler", "布局自检（线框标注 · 再点关闭）", () => void this.runProbe());
    probeRibbon.classList.add("wb-ribbon-probe");

    this.addCommand({
      id: "workbench-sim-mobile",
      name: "模拟移动端窄屏（390px + 移动端状态 + 底部工具栏占位）",
      callback: () => {
        const on = toggleMobileSim();
        new Notice(on ? "已开启移动端模拟（可在布局自检图例里退出）" : "已退出移动端模拟", 4000);
      },
    });

    // P4-3（2026-12-17）：主入口侧栏图标——旧 01 的功能菜单图标收编为合一插件唯一主入口，
    // 命令面板/功能菜单/侧栏三处同源，不再依赖用户记住命令名。
    const menuRibbon = this.addRibbonIcon("layout-grid", "工作台：功能菜单（全部视图与入口）", () => this.openFunctionMenu());
    menuRibbon.classList.add("wb-ribbon-menu");

    // 2026-12-19：重要命令上左侧 ribbon，常用入口不必再翻命令面板。
    const navRibbon = this.addRibbonIcon("compass", "工作台：视图导航（视图 / 模态页面 / 收藏）", () => this.openViewNav());
    navRibbon.classList.add("wb-ribbon-nav");
    const streamRibbon = this.addRibbonIcon("waves", "高亮块：溪流与地层（随机漫游 / 时间沉积）", () => {
      this.runCommandById("highlight-blocks-open-stream-strata");
    });
    streamRibbon.classList.add("wb-ribbon-stream");
    const roamRibbon = this.addRibbonIcon("shuffle", "工作台：随机漫游（笔记）", () => void this.openRandomNote());
    roamRibbon.classList.add("wb-ribbon-roam");
    const reverseRibbon = this.addRibbonIcon("sparkles", "反向创作（收纳 / 去重 / 作品与模板）", () => void this.openView(REVERSE_CREATION_VIEW_TYPE));
    reverseRibbon.classList.add("wb-ribbon-reverse");

    // 2027-01-02：高频命令直接上原生左侧 ribbon（快速大纲搜索 / 文档整理卡 / 写作台 / 整理台）。
    if (this.switches.outline) {
      const quickOutlineRibbon = this.addRibbonIcon("list-tree", "大纲：快速搜索大纲（全库即时）", () => this.openQuickOutlineSearch());
      quickOutlineRibbon.classList.add("wb-ribbon-quick-outline");
    }
    const noteFlowRibbon = this.addRibbonIcon("file-pen", "工作台：文档整理卡（当前笔记）", () => {
      this.runCommandById("workbench-note-flow");
    });
    noteFlowRibbon.classList.add("wb-ribbon-note-flow");
    if (this.switches.knowledge) {
      const writingRibbon = this.addRibbonIcon("pen-tool", "工作台：写作台（长篇创作）", () => void this.openView("writing-desk-view"));
      writingRibbon.classList.add("wb-ribbon-writing");
      const organizeRibbon = this.addRibbonIcon("layers", "工作台：整理台（整理记录 / 分类参考 / D→A 落位）", () => void this.openView("organize-desk-view"));
      organizeRibbon.classList.add("wb-ribbon-organize");
    }

    // P1 缓存收敛：一键清「可重建索引」。白名单在 core/cache/clear.ts，
    // 用户数据（评分/日记/领域词表/收录台账/阅读进度/回收站…）不在清单里。
    this.addCommand({
      id: "workbench-clear-cache",
      name: "清缓存（只清可重建索引，保留用户数据）",
      callback: () => void this.clearWorkbenchCache(),
    });
    // C-04：旧 `.repo-dashboard/` 退场——归档（安全）与删除（危险，二次确认）两个入口。
    this.addCommand({
      id: "workbench-archive-legacy-root",
      name: "归档旧版缓存目录（.repo-dashboard → 插件 legacy-archive/）",
      callback: () => void this.archiveLegacyRepoDashboard(),
    });
    this.addCommand({
      id: "workbench-delete-legacy-root",
      name: "删除旧版缓存目录（.repo-dashboard，不可恢复）",
      callback: () => void this.deleteLegacyRepoDashboard(),
    });

    // P6-4：从旧三插件手动迁移设置与界面状态。旧 02 的大块数据（高亮块缓存/扫描记录等）不自动导入、不伪造迁移。
    this.addCommand({
      id: "workbench-import-legacy",
      name: "从旧插件导入设置与界面状态（旧 02 大数据不迁移）",
      callback: () => void this.importLegacySettings(),
    });

    // P8-1（2026-12-17）：新手引导命令（随时可重看），并在真实 Obsidian 环境首次安装时自动弹一次。
    this.addCommand({
      id: "workbench-welcome-guide",
      name: "新手引导（快速上手与入口说明）",
      callback: () => this.openWelcomeGuide(),
    });
    this.scheduleFirstRunWelcome();
  }

  /** P8-1：打开新手引导面板 */
  openWelcomeGuide(): void {
    new WelcomeGuideModal(this.app, () => this.openFunctionMenu()).open();
  }

  /**
   * P8-1：仅在真实 Obsidian 首次启用时自动弹一次（localStorage 记忆）。
   * 冒烟/测试替身没有 `app.setting`，这里用该特征避开，绝不污染自动化环境。
   */
  private scheduleFirstRunWelcome(): void {
    try {
      const realApp = !!(this.app as unknown as { setting?: unknown }).setting;
      if (!realApp) return;
      if (window.localStorage.getItem(WELCOME_SEEN_KEY) === "1") return;
      window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
      const show = () => this.openWelcomeGuide();
      const ws = this.app.workspace as unknown as { onLayoutReady?: (cb: () => void) => void };
      if (typeof ws.onLayoutReady === "function") ws.onLayoutReady(() => window.setTimeout(show, 600));
      else window.setTimeout(show, 600);
    } catch {
      /* 本地存储不可用时不影响插件启动 */
    }
  }

  /**
   * P3：往所有视图上挂切换条。
   * 搬迁件的 onOpen 在原型上，这里只在实例上包一层（先跑原逻辑，再插条），业务文件零改动。
   * 02 的 React 视图用韧性模式：它 onOpen 里会 contentEl.empty() 一次，插入后由 MutationObserver 补位。
   */
  private attachSwitcherBar(view: View, viewType: string): void {
    const info = navIndex().get(viewType);
    if (!info) return;
    const target = view as unknown as { onOpen?: () => Promise<void> | void };
    const original = target.onOpen?.bind(view);
    if (original) {
      target.onOpen = async () => {
        await original();
        this.mountSwitcherBar(view, viewType);
      };
    }
    // 无 onOpen 的极少数视图也直接挂，不再让「没包装到」变成「没有切换条」
    this.mountSwitcherBar(view, viewType);
  }

  /** 按真实叶子重挂一遍：只补缺失的，已挂的由 mountViewSwitcherBar 自己判重。 */
  private mountAllSwitcherBars(): void {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view as unknown as View;
      const type = view?.getViewType?.();
      if (type) this.mountSwitcherBar(view, type);
    });
  }

  /** 不注入通用「专注列表」按钮的视图：没有“非列表区 + 列表区”的折叠结构 */
  private readonly noListFocusViews = new Set<string>([
    // 游戏化 / 画布 / 仪表盘类
    "health-center-view", // 小镇居民（体检）
    "field-manor-view", // 大河田野
    "memory-eco-view", // 记忆森林
    "star-map-view", // 星图
    "mine-view", // 矿脉
    "friend-view", // 伙伴
    "growth-trajectory-view", // 时光档案
    "vault-changelog-home", // 首页
    "vault-changelog-dashboard", // 指挥中心
    "vault-changelog-reading-profile", // 阅读画像
    "stats-view", // 统计视图
    // 自建聚焦按钮的列表视图：再注入全局同款会出现左右两个聚焦按钮
    "vault-changelog-card-workspace", // 卡片工作台
    "outline-board-view", // 大纲看板
    "flomo-view", // 闪念
    "vault-changelog-reading-calendar", // 读书日历
    // 2026-12-26：频道视图自带左栏（桌面双栏 / 移动抽屉）与右侧预览，全局聚焦按钮
    // 注入后会被当成 flex 子项塞到频道流左侧，且会隐藏频道左栏导致「回到频道列表」失效。
    "vault-changelog-channel",
  ]);

  private mountSwitcherBar(view: View, viewType: string): void {
    const info = navIndex().get(viewType);
    if (!info) return;
    mountViewSwitcherBar(
      view,
      {
        module: info.module,
        label: info.view.label,
        side: this.sideOfLeaf(view.leaf, info.view.side),
        openNav: () => this.openViewNav(),
        openFunctionMenu: () => this.openFunctionMenu(),
        openSettings: () => this.openWorkbenchSettings(),
        clearCache: () => void this.clearWorkbenchCache(),
        openLog: () => openLogPanel(this.app),
        runProbe: () => void this.runProbe(view.containerEl),
      },
      // 所有视图都开韧性模式：01/03 的异步 render 同样会 empty contentEl
      // 画布、游戏化、仪表盘类视图没有“头部+长列表”结构，注入「专注列表」只会平白多一条空工具条
      { resilient: true, listFocus: !this.noListFocusViews.has(viewType) },
    );
  }

  /** 实际落点优先：同一个视图可以从命令开在左/右/主区，导航里记的只是默认值 */
  private sideOfLeaf(leaf: WorkspaceLeaf, fallback: "main" | "left" | "right"): "main" | "left" | "right" {
    const root = (leaf as unknown as { getRoot?: () => unknown }).getRoot?.();
    if (root && root === (this.app.workspace as unknown as { leftSplit?: unknown }).leftSplit) return "left";
    if (root && root === (this.app.workspace as unknown as { rightSplit?: unknown }).rightSplit) return "right";
    return fallback;
  }

  /**
   * 无人值守体检入口：库根放 `.workbench-run-diagnostic` 后重启 Obsidian，
   * onLayoutReady 自动跑一次全量体检、写报告，然后删哨兵。
   * 避免“必须手点命令面板”才能拿到真实数据；哨兵不存在时零动作、零弹窗。
   */
  private async maybeRunDiagnosticFromSentinel(): Promise<void> {
    const flag = normalizePath(`${this.app.vault.configDir}/workbench-run-diagnostic`);
    try {
      if (!(await this.app.vault.adapter.exists(flag))) return;
      await this.app.vault.adapter.remove(flag);
      await this.runFullDiagnostic();
    } catch (e) {
      console.warn("[Workbench] 哨兵体检失败", e);
    }
  }

  private async runFullDiagnostic(): Promise<void> {
    new Notice("全量体检开始：会依次打开全部视图，画面会闪动，请勿操作；约 1 分钟。", 8000);
    const result = await runFullPass(this.app);
    new FullDiagnosticModal(this.app, result).open();
  }

  private openViewNav(): void {
    new ViewNavModal(this.app, {
      isRegistered: (id) => this.views.has(id),
      openView: (id) => void this.openView(id),
      isModuleEnabled: (id) => (isModuleId(id) ? this.switches[id] : false),
      isOpen: (id) => this.app.workspace.getLeavesOfType(id).length > 0,
      readState: (key, fallback) => this.store.getState("core", key, fallback),
      writeState: (key, value) => void this.store.setState("core", key, value),
      isCommandRegistered: (commandId) => this.isCommandRegistered(commandId),
      runCommand: (commandId) => this.runCommandById(commandId),
    }).open();
  }

  /** 快速大纲搜索（全库 H1~H6 即时筛选）：索引惰性构建，事件挂插件生命周期。 */
  private openQuickOutlineSearch(): void {
    if (!this.quickOutlineIndex) {
      this.quickOutlineIndex = new QuickOutlineIndex(this.app, (ref) => {
        this.registerEvent(ref);
      });
    }
    new QuickOutlineSearchModal(this.app, this.quickOutlineIndex).open();
  }

  /** 工作台：随机漫游（笔记）——从全库 Markdown 里随机开一篇到新页签，尽量避开当前正在看的。 */
  private async openRandomNote(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();
    if (!files.length) {
      new Notice("库里还没有 Markdown 笔记");
      return;
    }
    const activePath = this.app.workspace.getActiveFile()?.path;
    const pool = files.length > 1 && activePath ? files.filter((f) => f.path !== activePath) : files;
    const pick = pool[Math.floor(Math.random() * pool.length)] ?? files[0];
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.openFile(pick);
  }

  /** 功能菜单（导航页）：视图 + 功能两段目录。命令入口只走命令面板同款通道。 */
  private openFunctionMenu(): void {
    new FunctionMenuModal(this.app, {
      isViewRegistered: (id) => this.views.has(id),
      openView: (id) => void this.openView(id),
      isViewOpen: (id) => this.app.workspace.getLeavesOfType(id).length > 0,
      isModuleEnabled: (id) => (isModuleId(id) ? this.switches[id] : false),
      isCommandRegistered: (commandId) => this.isCommandRegistered(commandId),
      runCommand: (commandId) => this.runCommandById(commandId),
    }).open();
  }

  /** 插件内命令（不带前缀）是否已注册——功能菜单用它把假入口挡在门外。 */
  private isCommandRegistered(commandId: string): boolean {
    const commands = (this.app as unknown as {
      commands?: { commands?: Record<string, unknown>; editorCommands?: Record<string, unknown> };
    }).commands;
    const full = `${this.manifest.id}:${commandId}`;
    return !!(commands?.commands?.[full] ?? commands?.editorCommands?.[full]);
  }

  /**
   * 与命令面板同源执行一条插件内命令；不可执行时给原因并返回 false，不静默失败。
   * 批一反馈三「功能菜单很多打不开」的根因：checkCallback / editorCheckCallback 系命令
   * 在条件不满足（典型：没打开笔记）时，命令面板会灰掉，但 executeCommandById 是
   * 静默无反应——菜单点下去就是"打不开"。这里先探测一次（checking=true 只探不执行），
   * 条件不满足就 Notice 说原因；全过再真正执行。
   */
  private runCommandById(commandId: string): boolean {
    const registry = (this.app as unknown as {
      commands?: {
        commands?: Record<string, unknown>;
        editorCommands?: Record<string, unknown>;
        executeCommandById?: (id: string) => boolean;
      };
    }).commands;
    const full = `${this.manifest.id}:${commandId}`;
    // 2026-12-15 血案修复：`editorCallback` 命令（split-merge-note / 文档划线等）注册在
    // Obsidian 的 `editorCommands` 表里，这里原来只查 `commands` —— 功能菜单点「笔记重构」
    // 永远弹"尚未接入本插件"，其实命令注册得好好的。两表都查。
    const cmd = (registry?.commands?.[full] ?? registry?.editorCommands?.[full]) as
      | {
          checkCallback?: (checking: boolean) => boolean;
          editorCheckCallback?: (checking: boolean, editor: unknown) => boolean;
          editorCallback?: (editor: unknown) => void;
        }
      | undefined;
    if (!cmd) {
      new Notice(`「${commandId}」尚未接入本插件`);
      return false;
    }
    if (typeof cmd.checkCallback === "function" && !cmd.checkCallback(true)) {
      new Notice("该功能当前不可用：多半是还没打开一篇笔记");
      return false;
    }
    if (typeof cmd.editorCheckCallback === "function") {
      const editor = this.app.workspace.activeEditor?.editor;
      if (!editor) {
        new Notice("请先打开一个 Markdown 笔记编辑器");
        return false;
      }
      if (!cmd.editorCheckCallback(true, editor)) {
        new Notice("该功能当前不可用");
        return false;
      }
    }
    // 纯 editorCallback 命令同样要编辑器在场（与命令面板灰掉的语义一致），别静默空跑
    if (typeof cmd.editorCallback === "function" && !this.app.workspace.activeEditor?.editor) {
      new Notice("请先打开一个 Markdown 笔记编辑器");
      return false;
    }
    registry?.executeCommandById?.(full);
    return true;
  }

  /** P3-2：最近打开记在界面状态里（命令打开也记，不只导航弹窗里点的那次） */
  private rememberRecent(viewType: string): void {
    const list = pushRecent(this.store.getState("core", "nav-recent", []), viewType);
    void this.store.setState("core", "nav-recent", list);
  }

  /** 打开本插件的设置页并落到「工作台」这一栏（Obsidian 没有公开 API，取 setting 容器上的方法） */
  private openWorkbenchSettings(): void {
    const setting = (this.app as unknown as {
      setting?: { open: () => void; openTabById: (id: string) => void };
    }).setting;
    if (!setting) {
      new Notice("当前版本没有可用的设置入口：请从 设置 → 第三方插件 → 工作台 进入");
      return;
    }
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  /**
   * 01 旧命令 `diagnose-view-switcher` 的合一版：查"已开着的 01/03 视图是不是都挂上了切换条"。
   * 只报告事实，不修；复制到剪贴板并留一份文件（旧版也是这么做的，出问题时用户直接粘给作者）。
   * 2026-12-14 批一反馈：升级为「切换条 + 样式体检」——缺条逐叶查明细（疑似延迟视图），
   * 并实测 :root 令牌 / 金丝雀 computed / 样式表加载 / 模态壳；报告改用带「复制全文」按钮的模态页。
   */
  private async diagnoseViewSwitcher(): Promise<void> {
    const ids = this.views.ids().filter((id) => navIndex().has(id));
    const openIds = ids.filter((id) => this.app.workspace.getLeavesOfType(id).length > 0);
    const missingIds = openIds.filter((id) =>
      this.app.workspace.getLeavesOfType(id).some((leaf) => {
        const el = (leaf.view as unknown as { contentEl?: HTMLElement }).contentEl;
        return !el?.querySelector(".wb-switcher-bar");
      }),
    );
    const missing = missingIds.map((id) => ({
      id,
      leaves: this.app.workspace.getLeavesOfType(id).map((leaf) => {
        const v = leaf.view as unknown as {
          constructor?: { name?: string };
          getViewType?: () => string;
          contentEl?: HTMLElement;
          containerEl?: HTMLElement;
        };
        const el = v?.contentEl;
        return {
          ctor: v?.constructor?.name ?? "?",
          type: v?.getViewType?.() ?? "?",
          connected: el?.isConnected ?? false,
          childCount: el?.childElementCount ?? -1,
          barInContent: !!el?.querySelector(".wb-switcher-bar"),
          barInContainer: !!v?.containerEl?.querySelector(".wb-switcher-bar"),
        };
      }),
    }));
    const off = disabledModules(this.switches);
    const text = buildAuditText(
      {
        pluginId: this.manifest.id,
        version: this.manifest.version,
        totalViews: ids.length,
        openViews: openIds.length,
        withBar: openIds.length - missingIds.length,
        moduleOff: off.map((id) => MODULE_LABEL[id]),
        missing,
      },
      collectStyleFacts(this.app),
      new Date().toISOString(),
    );

    try {
      await copyToClipboard(text);
      await this.app.vault.adapter.write(`${this.app.vault.configDir}/switcher-diagnostic-vault.txt`, text);
    } catch {
      // 剪贴板失败不挡报告；文件写失败下面 Notice 里可见
    }
    new DiagnosticReportModal(this.app, "工作台 · 切换条体检报告", text, `${this.app.vault.configDir}/switcher-diagnostic-vault.txt`).open();
    new Notice("体检完成：报告已写入 .obsidian/switcher-diagnostic-vault.txt，可一键复制全文");
  }

  /**
   * P1：一键清缓存。
   * 只删 `core/cache/clear.ts` 白名单里的「重扫/重建能恢复」的索引；
   * 清前先扫一遍给数量与体积，再确认（取消/ESC 都按取消处理，不静默放行）。
   */
  private async clearWorkbenchCache(): Promise<void> {
    const baseDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    const fsPort = this.app.vault.adapter as unknown as CacheFsPort;

    let plan;
    try {
      plan = await planCacheClear(fsPort, baseDir);
    } catch (e) {
      new Notice(`清缓存：扫描失败（${e instanceof Error ? e.message : String(e)}）`);
      return;
    }

    if (plan.totalFiles === 0) {
      new Notice("没有可清的重建型缓存（用户数据与设置一个都没动）");
      return;
    }

    const kb = Math.round(plan.totalBytes / 1024);
    const lines = plan.groups
      .filter((g) => g.files.length > 0)
      .map((g) => `· ${g.label}：${g.files.length} 个文件（约 ${Math.round(g.bytes / 1024)}KB）`)
      .join("\n");

    const ok = await confirmModal(this.app, {
      title: "清缓存（只清可重建索引）",
      message: `将删除：\n${lines}\n\n${CACHE_CLEAR_PROTECTED_NOTE}\n\n清完后相关视图首次打开会重新扫描/重建，耗时随库大小。`,
      confirmText: `清 ${plan.totalFiles} 个文件（${kb}KB）`,
      danger: true,
    });
    if (!ok) return;

    const result = await runCacheClear(fsPort, plan);

    // P6-1：清完立刻让内存缓存与已开视图重取，而不是等下次重启。
    // ① 共享字数索引整表作废（磁盘那份已删，内存是旧账）；
    // ② 广播各模块 onCacheCleared，各自丢内存缓存（fragment-index / 块缓存）；
    // ③ 再发一次空路径 file-changed 兜底，已开视图统一重取。
    try {
      this.wordIndex.invalidateAll();
    } catch {
      /* 字数索引作废失败不影响清缓存结果 */
    }
    await this.host.broadcastCacheCleared();
    this.host.bus().emit({ type: "file-changed", path: "", kind: "modify" });

    const tail = result.failed.length
      ? `，失败 ${result.failed.length} 项（首个：${result.failed[0]}）`
      : "";
    new Notice(`已清 ${result.removed} 个文件（约 ${Math.round(result.bytes / 1024)}KB）${tail}，相关视图已刷新`);
  }

  /**
   * C-04：归档旧 `.repo-dashboard/`。整目录移到插件 `legacy-archive/repo-dashboard-<时间>`，
   * 不丢导出文件也不丢回滚可能；新缓存已在 `cache/changelog/`，旧根只是历史残留。
   */
  private async archiveLegacyRepoDashboard(): Promise<void> {
    const fsPort = this.app.vault.adapter as unknown as LegacyRootFs;
    const scan = await scanLegacyRoot(fsPort, LEGACY_STORAGE_DIR);
    if (!scan.exists) {
      new Notice("旧版缓存目录（.repo-dashboard）不存在，无需归档");
      return;
    }
    const baseDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    const archiveBase = `${baseDir}/legacy-archive`;
    const ok = await confirmModal(this.app, {
      title: "归档旧版缓存目录",
      message: `旧版缓存根 .repo-dashboard（${scan.files} 个文件 / ${scan.folders} 个目录）将整体移到：\n${archiveBase}/repo-dashboard-<时间>\n\n新缓存不受影响；归档保留 exports 与历史快照，确认新版稳定后可手工删除。`,
      confirmText: "归档",
      danger: false,
    });
    if (!ok) return;
    try {
      if (!(await fsPort.exists(archiveBase))) await this.app.vault.adapter.mkdir(archiveBase);
    } catch {
      /* mkdir 失败由后续 rename 报错兜底 */
    }
    const result = await archiveLegacyRoot(fsPort, LEGACY_STORAGE_DIR, archiveBase, legacyArchiveStamp());
    if (result.ok) {
      new Notice(`已归档旧版缓存目录 → ${result.to}`);
    } else {
      new Notice(`归档失败：${result.reason ?? "未知原因"}`);
    }
  }

  /** C-04：删除旧 `.repo-dashboard/`（危险，二次确认；导出文件也会一并删除）。 */
  private async deleteLegacyRepoDashboard(): Promise<void> {
    const fsPort = this.app.vault.adapter as unknown as LegacyRootFs;
    const scan = await scanLegacyRoot(fsPort, LEGACY_STORAGE_DIR);
    if (!scan.exists) {
      new Notice("旧版缓存目录（.repo-dashboard）不存在，无需删除");
      return;
    }
    const ok = await confirmModal(this.app, {
      title: "删除旧版缓存目录（不可恢复）",
      message: `将永久删除旧版缓存根 .repo-dashboard（${scan.files} 个文件 / ${scan.folders} 个目录）。\n\n其中 exports/ 下的导出文件也会一并删除；不确定时请改用「归档旧版缓存目录」。`,
      confirmText: `永久删除 ${scan.files} 个文件`,
      danger: true,
    });
    if (!ok) return;
    const result = await deleteLegacyRoot(fsPort, LEGACY_STORAGE_DIR);
    if (result.ok) {
      new Notice("已删除旧版缓存目录 .repo-dashboard");
    } else {
      new Notice(`删除失败：${result.reason ?? "未知原因"}`);
    }
  }

  /**
   * P6-4：从旧三插件一键导入设置与界面状态。
   * 读 `.obsidian/plugins/<旧插件>/data.json`（按 manifest id 发现，目录名任意）→ buildPlan/compose
   * → 预览（各类计数 + 问题 + 没读到的源）→ 确认后并入当前配置。**不覆盖已有值**（幂等、保护当前配置），
   * 大块用户数据不搬（仍在旧插件里，见 compose 的 _legacy 留档）。
   */
  private async importLegacySettings(): Promise<void> {
    const pluginsDir = `${this.app.vault.configDir}/plugins`;
    const fsPort = this.app.vault.adapter as unknown as LegacyFsPort;

    let snapshots, missing;
    try {
      ({ snapshots, missing } = await readLegacySnapshots(fsPort, pluginsDir));
    } catch (e) {
      new Notice(`读取旧插件配置失败（${e instanceof Error ? e.message : String(e)}）`);
      return;
    }
    if (Object.keys(snapshots).length === 0) {
      new Notice("没找到旧插件的 data.json（更好的仓库 / 高亮块 / 超级大纲），无需导入。");
      return;
    }

    const plan = buildPlan(snapshots);
    const { data, issues } = compose(snapshots, plan);
    const verifyIssues = verify(data);

    const lines: string[] = [];
    lines.push(`将从 ${Object.keys(snapshots).length} 个旧插件导入：`);
    for (const p of ["01", "02", "03"] as const) {
      if (snapshots[p]) lines.push(`· ${PLUGIN_LABEL[p]}：${plan.byPlugin[p] ?? 0} 个旧键`);
    }
    lines.push("");
    lines.push(`设置项 → ${plan.counts.setting} 个 · 界面状态 → ${plan.counts.state} 个 · 大块数据不搬 ${plan.counts.data} 个`);
    if (missing.length) lines.push(`\n没读到：${missing.join("；")}`);
    const allIssues = [...issues, ...verifyIssues];
    if (allIssues.length) lines.push(`\n问题（前 5）：\n${allIssues.slice(0, 5).map((i) => "· " + i).join("\n")}`);
    lines.push("\n只补空缺、不覆盖你已在合一里改过的配置；本入口只迁移设置与界面状态。");
    if (snapshots["02"]) {
      lines.push("旧 02 高亮块的大块数据（高亮块缓存、扫描记录、统计/健康数据等）仍留在旧 02 插件自己的目录与 data.json，本插件不自动导入、不复制成假缓存。");
    }

    const ok = await confirmModal(this.app, {
      title: "从旧插件导入设置与界面状态",
      message: lines.join("\n"),
      confirmText: "导入设置",
    });
    if (!ok) return;

    const result = await this.store.importMigration(data);
    new Notice(
      `已导入 ${result.imported.length} 项设置/状态` +
        (result.skipped.length ? `（${result.skipped.length} 项已有值，未覆盖）` : "") +
        "，部分视图可能需重载生效。",
    );
  }

  /**
   * 01 缓存根（M3-44）：先定根，再搬一次。
   * 顺序不能反 —— 搬迁目标就是这里写下的根；根必须在模块取路径之前写好。
   * 只复制不删：旧 `.repo-dashboard/` 留作回滚，确认新版跑稳后再由用户手工清。
   */
  private async initChangelogCache(): Promise<void> {
    setChangelogCacheDir(`${this.app.vault.configDir}/plugins/${this.manifest.id}/cache/${CHANGELOG_CACHE_MODULE}`);
    const adapter = this.app.vault.adapter;
    const reportPath = `${changelogCacheDir()}/_migration.json`;
    // 2026-12-21 · C-01：布局版本门控。已完成过 v2 迁移且非失败态，直接跳过探测/遍历，
    // 避免每次启动 list 整个 cache/changelog（含 4.6 万孤儿）并重写报告。
    try {
      if (await adapter.exists(reportPath)) {
        const prev = JSON.parse(await adapter.read(reportPath)) as {
          layoutVersion?: number;
          status?: string;
        };
        if (
          typeof prev?.layoutVersion === "number" &&
          prev.layoutVersion >= MIGRATION_LAYOUT_VERSION &&
          prev.status !== "failed"
        ) {
          return;
        }
      }
    } catch {
      /* 报告损坏/不可读：按未迁移处理 */
    }
    try {
      const r = await migrateChangelogCache(
        adapter,
        LEGACY_STORAGE_DIR,
        changelogCacheDir(),
        CHANGELOG_CACHE_LEGACY_EXCLUDE,
        CHANGELOG_CACHE_LEGACY_DIRS,
      );
      if (r.status === "migrated") {
        const kb = Math.round(r.bytes / 1024);
        const tail = r.errors.length ? `，失败 ${r.errors.length} 项（首个：${r.errors[0]}）` : "";
        logInfo(`01 缓存已搬入插件目录：${r.files} 个文件 / ${kb}KB${tail}`);
      } else if (r.status === "failed") {
        console.error(`[workbench] 01 缓存搬迁失败（旧目录仍可用）：${r.errors[0] ?? "未知原因"}`);
      }
      // 只在真正执行过迁移（migrated / failed）或首次确认无旧根时写报告；命中门控后不再重复写。
      if (r.status !== "skipped" || !(await adapter.exists(reportPath))) {
        await adapter
          .write(
            reportPath,
            JSON.stringify(
              {
                layoutVersion: MIGRATION_LAYOUT_VERSION,
                at: new Date().toISOString(),
                from: LEGACY_STORAGE_DIR,
                to: changelogCacheDir(),
                status: r.status,
                files: r.files,
                bytes: r.bytes,
                errors: r.errors,
              },
              null,
              2,
            ),
          )
          .catch(() => undefined);
      }
    } catch (e) {
      // 搬不动不能让插件起不来：旧目录还在，这些路径的回退读取仍能用
      console.error("[workbench] 01 缓存搬迁失败，仍按旧目录工作", e);
    }
  }

  /**
   * 主动注入成品 styles.css。
   * 动机：Obsidian 只在应用启动/插件启用时读插件 CSS，开发期替换 styles.css 后
   * 常出现「main.js 已新、界面还是旧 CSS」；本方法保证每次 onload 都拿到当前文件。
   * 若应用已加载同一份 CSS，会出现两份相同规则——后注入的在后，视觉结果一致。
   */
  private async installRuntimeStyles(): Promise<void> {
    const id = `workbench-runtime-styles-${this.manifest.id}`;
    document.getElementById(id)?.remove();
    const base = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    const path = normalizePath(`${base}/styles.css`);
    try {
      const css = await this.app.vault.adapter.read(path);
      if (!css.trim()) return;
      const style = document.createElement("style");
      style.id = id;
      style.textContent = css;
      document.head.appendChild(style);
      this.register(() => style.remove());
    } catch (e) {
      console.warn("[Workbench] 样式注入失败，回退到 Obsidian 自带加载", e);
    }
  }

  /** 日志目录与读写面：统一放插件目录 `cache/logs/`，不碰 data.json、不进仓库根 */
  private logEnv() {
    const adapter = this.app.vault.adapter;
    const base = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    return {
      dir: `${base}/cache/logs`,
      adapter: {
        exists: (p: string) => adapter.exists(p),
        read: (p: string) => adapter.read(p),
        write: (p: string, d: string) => adapter.write(p, d),
        remove: (p: string) => adapter.remove(p),
        rename: (a: string, b: string) => adapter.rename(a, b),
        mkdir: (p: string) => adapter.mkdir(p),
        list: async (p: string) => {
          const listed = await adapter.list(p);
          return { files: listed.files, folders: listed.folders };
        },
      },
    };
  }

  /** 布局自检的装配入口：把 vault 的读写面摘成探针只认的三个成员。
   *  fromView：从某个视图的头部菜单发起时传入，自检**以该视图为准**（不抢活动 leaf）。 */
  private async runProbe(fromView?: HTMLElement): Promise<void> {
    const adapter = this.app.vault.adapter;
    const configDir = this.app.vault.configDir;
    const message = await probeLayout(
      {
        configDir,
        read: (path) => adapter.read(path),
        write: (path, data) => adapter.write(path, data),
      },
      { preferredHost: hostFrom(fromView ?? null) },
    );
    new Notice(message, 6000);
    const ribbon = document.querySelector(".wb-ribbon-probe");
    ribbon?.setAttribute("data-wb-probe-active", isProbeActive() ? "true" : "false");
  }

  /** C-06：缓存诊断快照（控制台/诊断面板/基准脚本统一入口） */
  async getCacheDiagnostics() {
    const adapter = this.app.vault.adapter as unknown as Parameters<typeof collectCacheDiagnostics>[0];
    const diag = await collectCacheDiagnostics(adapter);
    return { ...diag, summary: formatCacheDiagnostics(diag) };
  }

  async onunload(): Promise<void> {
    disposeMobileSim();
    // 别名代理按安装逆序摘除：先拆后装的 03 代理，再拆 02，避免回退到中间层代理。
    this.disposeLegacyAliasesOutline?.();
    this.disposeLegacyAliasesOutline = null;
    this.outlineRuntime = null;
    this.disposeLegacyAliases?.();
    this.disposeLegacyAliases = null;
    this.knowledgeRuntime = null;
    this.disposeLegacyBridge?.();
    this.disposeLegacyBridge = null;
    uninstallLogCapture();
    // C-05：卸载收尾顺序——搜索缓存脏数据 → 通用原子写队列 → 运行日志 → 模块卸载
    // （设置/快照等模块自身的 flush 在 host.unload 里按生命周期收口）
    try { await flushSharedSearchCache(); } catch { /* 不阻塞卸载 */ }
    try { await flushAtomicWrites(); } catch { /* 不阻塞卸载 */ }
    await flushRuntimeLog();
    await this.host?.unload();
    // M3-74：摘掉本插件注册过的全部视图标签页。
    // Obsidian 不会替插件 detach 自己 registerView 的类型（02 原仓 main.tsx:4497 就是为这个
    // 补的：只摘 4 个时另外 12 个标签页会残留成空白面板）。这里按 ViewRegistry 的 ids 全遍历，
    // 新增视图不会再漏；要在 host.unload() 之后摘，让视图的 onClose 还能用到服务。
    for (const id of this.views.ids()) {
      try {
        this.app.workspace.getLeavesOfType(id).forEach((leaf) => leaf.detach());
      } catch {
        /* 退出阶段忽略：某个视图 detach 失败不该影响后面的 */
      }
    }
  }

  /** 库事件 → 工作台事件：模块只认那三类，不直接碰 vault.on */
  private bindVaultEvents(): void {
    const bus = this.host.bus();
    const pathOf = (file: TAbstractFile) => file.path;

    this.registerEvent(
      this.app.vault.on("create", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "create" })),
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "modify" })),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "delete" })),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) =>
        // M3-51：带上旧路径 —— 两份按路径建的索引（fragIndex / BlockRefIndex）要靠它摘旧条目
        bus.emit({ type: "file-changed", path: pathOf(file), kind: "rename", oldPath }),
      ),
    );
  }

  /** 跳转：打开某篇笔记并把光标落到第 line 行（0 基）。模块只能通过 navigate 调到它 */
  private async openAt(path: string, line?: number): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`找不到笔记：${path}`);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
    if (typeof line !== "number") return;
    const view = leaf.view;
    if (!(view instanceof MarkdownView)) return;
    const editor = view.editor;
    const target = Math.max(0, Math.min(Math.trunc(line), Math.max(0, editor.lineCount() - 1)));
    const pos = { line: target, ch: 0 };
    editor.setCursor(pos);
    editor.scrollIntoView({ from: pos, to: pos }, true);
  }

  private async openView(
    viewType: string,
    opts?: { tab?: string; side?: "main" | "left" | "right" },
  ): Promise<void> {
    // 融合收编重定向（P1-2e）：旧命令 / 旧桥调用的已收编 id 统一落到新中枢对应模式
    const resolved = resolveFusionTarget(viewType, opts);
    viewType = resolved.viewId;
    opts = resolved.opts;
    // 没注册的视图分两种原因，别混成一句"还没接入"：模块被关掉，还是真没接
    if (!this.views.has(viewType)) {
      const module = navIndex().get(viewType)?.module;
      if (module && !this.switches[module]) {
        new Notice(`${MODULE_LABEL[module]} 模块已关闭：设置 → 工作台 → 模块启用 里打开并重载插件`);
      } else {
        logInfo(`视图 ${viewType} 还没接入，跳过打开`);
      }
      return;
    }
    const existing = this.app.workspace.getLeavesOfType(viewType);
    // 侧栏视图（01/03 的多数面板）要开在侧栏，开成主区页签等于把侧栏面板横着拉满。
    // 默认落点由导航索引一处定义；opts.side 只给"同一视图两种落点"的少数命令覆盖用。
    const side = opts?.side ?? navIndex().get(viewType)?.view.side ?? "main";
    // 2026-12-18：按落点甄别已有 leaf。旧版本把写作台等侧栏视图开进过主区，或工作区里留着
    // 之前的错位 leaf，若只看 getLeavesOfType()[0] 会一直复用错位页签、怎么点都还在主区。
    let leaf: WorkspaceLeaf | undefined;
    const wrongSide: WorkspaceLeaf[] = [];
    for (const candidate of existing) {
      const at = this.leafSide(candidate);
      if (at === side || at === null) {
        leaf = candidate;
        break;
      }
      wrongSide.push(candidate);
    }
    if (!leaf) {
      if (side === "right" || side === "left") {
        leaf = await this.app.workspace.ensureSideLeaf(viewType, side, {
          active: true,
          split: false,
          reveal: true,
        });
      } else {
        leaf = this.app.workspace.getLeaf("tab");
      }
    }
    await leaf.setViewState({ type: viewType, active: true });
    this.app.workspace.revealLeaf(leaf);
    // 默认导航入口打开侧栏视图时，清掉同视图留在错位区域的旧 leaf，避免同一面板一主一侧并存
    if (opts?.side === undefined && wrongSide.length > 0) {
      for (const stale of wrongSide) {
        try {
          void (stale as unknown as { detach?: () => unknown }).detach?.();
        } catch {
          /* 旧 leaf 已随布局关闭则忽略 */
        }
      }
    }
    this.rememberRecent(viewType);
    // 落地到指定页签：外壳视图（如链接体检）自己有 selectTab，有就喊一声，没有就停在默认页签
    if (opts?.tab) {
      const view = leaf.view as unknown as { selectTab?: (tab: string) => unknown };
      if (typeof view.selectTab === "function") await view.selectTab(opts.tab);
    }
  }

  /** 判断已有 leaf 当前落在左栏 / 右栏 / 主区；测试替身或未知环境返回 null（按旧行为复用）。 */
  private leafSide(leaf: WorkspaceLeaf): "left" | "right" | "main" | null {
    try {
      const ws = this.app.workspace as unknown as {
        leftSplit?: unknown;
        rightSplit?: unknown;
      };
      const root = (leaf as unknown as { getRoot?: () => unknown }).getRoot?.();
      if (root && root === ws.leftSplit) return "left";
      if (root && root === ws.rightSplit) return "right";
      const el = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
      if (el && typeof el.closest === "function") {
        if (el.closest(".mod-left-split")) return "left";
        if (el.closest(".mod-right-split")) return "right";
        if (el.closest(".workspace-tabs, .workspace-leaf")) return "main";
      }
      return null;
    } catch {
      return null;
    }
  }

  /** 自检：只报告事实，不修任何东西 */
  private showSelfCheck(): void {
    const mods = this.host
      .registeredIds()
      .map((id) => {
        const hit = this.loadMs.find((m) => m.id === id);
        return `${id}${hit ? ` ${hit.ms}ms` : " 未加载"}`;
      })
      .join(" · ");
    const data = this.store.snapshot();
    const settingKeys = Object.values(data.modules).reduce((sum, bag) => sum + Object.keys(bag).length, 0);
    const stateKeys = Object.values(data.state ?? {}).reduce((sum, bag) => sum + Object.keys(bag).length, 0);
    const viewStats = this.views.stats();
    const coverage = navCoverage();
    const off = disabledModules(this.switches);
    const settingItems = this.registry.list().reduce((sum, section) => sum + section.items.length, 0);
    const lines = [
      `版本：v${this.manifest.version}`,
      `模块：${mods || "无（全部关闭）"}`,
      `模块开关：${off.length ? `关闭 ${off.map((id) => MODULE_LABEL[id]).join(" / ")}` : "三个全开"}`,
      `视图：${viewStats.legacy} 个旧 id + ${viewStats.added} 个新增（共 ${this.views.ids().length}）`,
      `导航：${coverage.inNav}/${coverage.total} 已收录 · 缺 ${coverage.missing.length} · 重复 ${coverage.duplicated.length}`,
      `设置区：${this.registry.list().length} · 声明项：${settingItems} · 已落盘设置键：${settingKeys}`,
      `界面状态键：${stateKeys} · 事件订阅：${JSON.stringify(this.host.bus().counts())}`,
      `旧数据留档：${data._legacy ? "有" : "无"}`,
    ];
    new Notice(lines.join("\n"), 10000);
    logInfo("自检\n" + lines.join("\n"));
  }
}
