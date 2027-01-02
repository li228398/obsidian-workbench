// 大纲与质量模块 · 模块壳（M1-2）
// M1-2 先接一个真视图（heading-word-count，老 id 不变），其余 11 个随模块搬迁再接。

import { Notice, TFile, type App, type Editor, type MarkdownView, type WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import { HeadingWordCountView } from "./heading-word-count-view.ts";
import { LinkHealthView } from "./ports/03/link-health-view.ts";
import { AuthorSummaryView } from "./ports/03/author-summary-view.ts";
import { MeaninglessLinkView } from "./ports/03/meaningless-link-view.ts";
import { BookEntryView } from "./ports/03/book-entry-view.ts";
import { BookmarkView } from "./ports/03/bookmark-view.ts";
import { LinkCheckupView } from "./ports/03/link-checkup-view.ts";
import { FolderOutlineView } from "./ports/03/folder-outline-view.ts";
import { BooksCenterView, BOOKS_CENTER_VIEW_TYPE, openBooksCenterTab } from "./books-center-view.ts";
import { OutlineBoardView } from "./ports/03/outline-board-view.ts";
import { HealthCenterView } from "./ports/03/health-center-view.ts";
import { DuplicateBrowserView } from "./ports/03/duplicate-browser-view.ts";
import { TaskBoardView } from "./ports/03/task-view.ts";
import type { TaskBoardPluginLike as TaskBoardPlugin } from "./ports/03/task-view.ts";
import { createLegacyBridge, LEGACY_SETTING_KEYS, outlineSettingsItems } from "./legacy-bridge.ts";
import { insertOrUpdateToc, removeToc } from "./ports/03/outline-toc.ts";
import {
  buildSectionMarkdown,
  computeSectionRange,
  sanitizeFileName,
  type SectionHeading,
} from "./ports/03/section-export.ts";
import { DiffMergeHost, workbenchManifest } from "./diff-merge-host.ts";
import { BookmarkEditorMark } from "./ports/03/bookmark-editor-mark.ts";
import { flashExtension } from "./ports/03/flash-highlight.ts";
import { HeadingCountMark } from "./ports/03/heading-count-mark.ts";
import { SectionScoreMark } from "./ports/03/section-score-mark.ts";
import { DuplicateHeadingMark } from "./ports/03/duplicate-heading-mark.ts";
import { openDuplicateLineMenu } from "./dup-line-menu.ts";
import { openBookmarkLineMenu } from "./bookmark-line-menu.ts";
import { renameBookmarkHeading } from "./bookmark-rename.ts";
import { promptText } from "./ports/03/bookmark-view.ts";
import { UndoStack } from "./ports/03/undo-stack.ts";
import { buildWaypointLine, insertLineAfter } from "./ports/03/reading-waypoint.ts";
import type { HeadingInfo } from "./ports/03/types.ts";
import type { HeadingBookmark } from "./ports/03/bookmark-store.ts";
import { FLOATING_TOC_DEFAULTS } from "./public.ts";
import { toggleHeadingIrrelevant, setHeadingScore } from "./ports/03/outline-attr-writer.ts";
import { isExcludedMark, stripScoreMark } from "./ports/03/section-score-markup.ts";
import {
  findOrphanTimeTagLines,
  readTimeTagAt,
  removeLinesAt,
  writeTimeTagAt,
} from "./ports/03/floating-toc.ts";
import { ConfirmModal } from "./ports/03/confirm-modal.ts";
import { collectNormalizeItems, HeadingNormalizeModal } from "./heading-normalize-modal.ts";
import { runNativeBookmarkImport } from "./bookmark-native-import.ts";
import type {
  EditorToolbarHandle,
  EditorToolbarSettingsHost,
  FloatingTocSettings,
  FloatingTocSettingsHost,
  OutlineServices,
} from "./public.ts";
import { sanitizeToolbarCommands } from "./ports/03/editor-toolbar-core.ts";

let disposers: Array<() => void> = [];
/** 重复标题装饰的实例（模块级：忽略状态变化后要就地 refresh，见 openDuplicateLineMenu） */
let duplicateMark: DuplicateHeadingMark | null = null;
/** 编辑工具栏句柄（迁移 P2-1）：卸载时移除已注入条带与工作区监听 */
let toolbarHandle: EditorToolbarHandle | null = null;
/**
 * 全局撤销栈（M3-59）：目前只有「重命名标题」往里压。
 * 本类零 Obsidian 依赖、可单测，是原样搬入的 legacy `undo-stack.ts`。
 */
const undoStack = new UndoStack(10);

/** 带「撤销」按钮的提示条（照 legacy `noticeWithUndo`，撤销栈按 id 精确移除） */
function noticeWithUndo(msg: string, entryId: number): void {
  const wrap = document.createElement("div");
  wrap.className = "hdd-undo-notice";
  const span = document.createElement("span");
  span.textContent = msg;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "撤销";
  btn.className = "hdd-undo-btn";
  btn.setAttribute("aria-label", "撤销上一步");
  btn.addEventListener("click", () => {
    void undoStack.undoById(entryId).then((r) => {
      if (!r.ok) new Notice("这次操作已撤销过或已被新操作覆盖。");
    });
  });
  wrap.append(span, btn);
  new Notice(wrap as unknown as DocumentFragment);
}

/**
 * 局部大纲导出（P4-4 补接旧 03 `runExportSection`）：把光标所在（或其上方最近）
 * 标题的整节抽成一篇新笔记。只读源笔记、只新建目标笔记——不改动原笔记。
 * 范围/提级/来源标注全部复用纯函数 `section-export.ts`（与字数面板同一口径）。
 */
export async function exportSectionAtCursor(
  app: App,
  editor: Editor,
  view: MarkdownView,
): Promise<void> {
  const file = view.file;
  if (!file) {
    new Notice("请先打开一个文件");
    return;
  }
  const raw = app.metadataCache.getFileCache(file)?.headings ?? [];
  if (raw.length === 0) {
    new Notice("当前笔记没有标题，没有可导出的章节。");
    return;
  }
  const headings: SectionHeading[] = raw.map((h) => ({
    heading: h.heading,
    level: h.level,
    startLine: h.position.start.line,
  }));
  const line = editor.getCursor().line;
  // 光标在第一个标题之前时，旧口径同款：默认导出第一节
  let index = headings.length - 1;
  while (index > 0 && headings[index].startLine > line) index--;
  if (headings[index].startLine > line) index = 0;

  try {
    const content = await app.vault.cachedRead(file);
    const lines = content.split("\n");
    const range = computeSectionRange(headings, index, lines.length);
    const md = buildSectionMarkdown({
      lines,
      range,
      headingLevel: headings[index].level,
      promote: true,
      sourceLink: `[[${file.basename}#${headings[index].heading}]]`,
      includeSource: true,
      sourceStyle: "hidden",
    });
    if (!md.trim()) {
      new Notice("这一节是空的，没有可导出的内容。");
      return;
    }
    const base = sanitizeFileName(headings[index].heading) || "未命名章节";
    const dir = file.parent?.path ?? "";
    let target = dir ? `${dir}/${base}.md` : `${base}.md`;
    for (let n = 2; app.vault.getAbstractFileByPath(target); n++) {
      target = dir ? `${dir}/${base} ${n}.md` : `${base} ${n}.md`;
    }
    const created = await app.vault.create(target, md);
    void app.workspace.getLeaf(true).openFile(created);
    new Notice(`已导出「${headings[index].heading}」到 ${created.basename}`);
  } catch (e) {
    console.error("[section-export] 导出章节失败:", e);
    new Notice("导出章节失败，详情见控制台。");
  }
}

/**
 * 收藏 / 取消收藏某文件某行的标题 —— 命令 toggle-heading-bookmark 与 01 块菜单共用实现。
 * 逐句对齐旧命令逻辑（软定位、已收藏则移除、新增才压撤销栈）。
 */
async function toggleHeadingBookmarkAt(services: OutlineServices, filePath: string, line: number): Promise<void> {
  const heading = services.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
  if (!heading) {
    new Notice(
      services.headingIndex.isReady()
        ? "这里不是大纲标题（把光标放到标题行或其正文内再试）"
        : "索引尚未就绪，请稍候或执行「重建大纲索引」",
    );
    return;
  }
  const existing = services.bookmarkStore.findByLocation(filePath, heading.coreTitle, line);
  if (existing) {
    services.bookmarkStore.removeNode(existing.id);
    services.bookmarkStore.notifyChange();
    new Notice(`已取消收藏：${existing.title}`);
    return;
  }
  const result = services.bookmarkStore.addBookmark({
    filePath,
    title: heading.original || heading.coreTitle,
    coreTitle: heading.coreTitle,
    level: heading.level ?? 1,
    line,
    ancestorTitles: [],
    contentFingerprint: "",
    occurrence: 1,
    wordCount: 0,
  });
  if (result.ok) {
    services.bookmarkStore.notifyChange();
    const label = heading.original || heading.coreTitle;
    new Notice(`已收藏：${label}`);
    // 与 legacy 口径一致：只给「新增收藏」压撤销（逆操作=移除该节点）；
    // 手动取消收藏不压重新添加，避免行号漂移后误重建。
    const bookmarkId = result.bookmark?.id;
    if (bookmarkId) {
      undoStack.push({
        kind: "bookmark",
        label: `收藏「${label}」`,
        run: () => {
          const removed = services.bookmarkStore.removeNode(bookmarkId);
          services.bookmarkStore.notifyChange();
          if (removed) new Notice(`已取消收藏：${label}`);
          return true;
        },
      });
    }
  } else {
    new Notice("收藏未生效：该标题可能已在收藏中，或数据校验未通过。");
  }
}

async function addHeadingBookmarkAtGroup(
  services: OutlineServices,
  filePath: string,
  line: number,
  groupId?: string,
): Promise<"added" | "duplicate" | "skipped"> {
  const heading = services.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
  if (!heading) return "skipped";
  const existing = services.bookmarkStore.findByLocation(filePath, heading.coreTitle, line);
  if (existing) return "duplicate";
  const result = services.bookmarkStore.addBookmark(
    {
      filePath,
      title: heading.original || heading.coreTitle,
      coreTitle: heading.coreTitle,
      level: heading.level ?? 1,
      line,
      ancestorTitles: [],
      contentFingerprint: "",
      occurrence: 1,
      wordCount: 0,
    },
    groupId,
  );
  if (!result.ok) return result.reason === "duplicate" ? "duplicate" : "skipped";
  services.bookmarkStore.notifyChange();
  const label = heading.original || heading.coreTitle;
  const bookmarkId = result.bookmark?.id;
  if (bookmarkId) {
    undoStack.push({
      kind: "bookmark",
      label: `收藏「${label}」`,
      run: () => {
        const removed = services.bookmarkStore.removeNode(bookmarkId);
        services.bookmarkStore.notifyChange();
        if (removed) new Notice(`已取消收藏：${label}`);
        return true;
      },
    });
  }
  return "added";
}

function openHeadingNormalizeModal(view: MarkdownView): void {
  const file = view.file;
  if (!file) {
    new Notice("请先打开一个文件");
    return;
  }
  try {
    const enabled = new Set<"trim" | "dedupe-suffix">(["trim", "dedupe-suffix"]);
    const items = collectNormalizeItems(view.app, file, enabled);
    new HeadingNormalizeModal(view.app, file, items).open();
  } catch (e) {
    console.error("[heading-normalize] 扫描失败:", e);
    new Notice("标题规范化扫描失败，详情见控制台。");
  }
}

async function promptHeadingTimeForActive(
  services: OutlineServices,
  target: { line: number; text: string },
): Promise<void> {
  const file = services.appPort.workspace.getActiveFile() as TFile | null;
  if (!file) {
    new Notice("请先打开一篇 markdown 文档");
    return;
  }
  try {
    const raw = await services.appPort.vault.cachedRead(file as never);
    const cur = readTimeTagAt(String(raw).split("\n"), target.line);
    const input = await promptText(
      services.appPort as never,
      `给「${target.text}」打时间标记`,
      "如 1368-1420 清初 顾炎武（也支持 2026-05、公元前221、清初）",
      cur ?? "",
      [],
    );
    if (input === null) return;
    const latest = String(await services.appPort.vault.cachedRead(file as never));
    const before = latest.split("\n");
    const res = writeTimeTagAt(before, target.line, input.trim());
    if (!res.changed) {
      new Notice("内容没变，未改动文件");
      return;
    }
    await services.appPort.vault.modify(file as never, res.lines.join("\n"));
    const delta = res.lines.length - before.length;
    if (delta !== 0) services.bookmarkStore.shiftLines(file.path, target.line + 1, delta);
    new Notice(input.trim() ? "已保存时间标记" : "已删除时间标记");
  } catch (e) {
    console.error("[HDD] 写入时间标记失败:", e);
    new Notice("写入时间标记失败，详情见控制台。");
  }
}

export function createOutlineModule(services: OutlineServices): WorkbenchModule {
  /** onload 时记下模块上下文：设置页改了工具栏开关后要立刻回写并刷新已挂载工具条。 */
  let activeCtx: ModuleContext | null = null;
  const openToolbarCustomizer = (): void => {
    if (toolbarHandle) {
      toolbarHandle.customize();
      return;
    }
    new Notice("编辑工具栏还没加载完成，请稍后再试。", 3000);
  };
  const openBookmarkImportJson = (): void => {
    if (services.openBookmarkBackupImport) {
      services.openBookmarkBackupImport();
      return;
    }
    new Notice("当前环境无法打开文件选择器（需在 Obsidian 桌面端或移动端运行本插件）。", 7000);
  };

  return {
    id: "outline",
    label: MODULE_LABEL.outline,
    order: MODULE_ORDER.outline,
    settingsSection(): SettingsSection {
      return {
        id: "outline",
        title: "大纲与质量",
        desc: "搬迁视图的偏好；键名与旧插件一一对应。编辑工具栏的启停与排序入口也在这里。",
        order: MODULE_ORDER.outline,
        items: [
          // 编辑工具栏放最前：之前只藏在命令面板，设置页里看不到开关与排序入口。
          {
            key: "toolbar-enabled",
            label: "启用编辑工具栏",
            kind: "toggle",
            group: "编辑工具栏",
            desc: "只在笔记页顶部显示一排编辑命令；插件视图不显示。打开时会一并清掉桌面收起 / 移动端隐藏态，避免「开了却看不到」。",
            default: true,
          },
          {
            key: "toolbar-collapsed",
            label: "桌面端默认收起",
            kind: "toggle",
            group: "编辑工具栏",
            desc: "收起后工具条从布局中完全消失；可用命令「编辑工具栏：收起 / 展开」或下面按钮唤回，状态跨重启保留。",
            default: false,
          },
          {
            key: "toolbar-mobile-visible",
            label: "移动端默认显示",
            kind: "toggle",
            group: "编辑工具栏",
            desc: "开启时手机上也以完整工具条打开；关闭则移动端始终收起，需手动展开。",
            default: true,
          },
          {
            key: "customize-editor-toolbar",
            label: "添加命令与排序",
            kind: "button",
            group: "编辑工具栏",
            buttonText: "打开自定义面板…",
            desc: "从全部 Obsidian 命令（含其它插件）里添加按钮、生成子命令合集，拖动或按 ↑↓ 调整顺序，也能改显示名 / 图标、删除或恢复默认。",
            action: openToolbarCustomizer,
          },
          ...outlineSettingsItems(),
          {
            key: "open-bookmark-backup-import",
            label: "收藏 · 从 JSON 备份回导",
            kind: "button",
            group: "大纲收藏",
            desc: "选择高亮块 App「喜欢与大纲」导出的 hlb-prefs-backup JSON（或 snapshot.json）；先预览可恢复 / 已存在 / 未找到条目，再选择合并导入或确认后覆盖恢复。只回导大纲收藏，喜欢文档来自 Obsidian 原生书签，不受影响。",
            buttonText: "选择备份 JSON…",
            action: openBookmarkImportJson,
          },
        ],
      };
    },
    async onSettingsChanged(key: string, value: unknown): Promise<void> {
      if (!activeCtx || !key.startsWith("toolbar-")) return;
      // 设置页里重新启用工具栏时，一并清掉桌面收起 / 移动端隐藏态（与自定义面板同口径）。
      if (key === "toolbar-enabled" && value === true) {
        await Promise.allSettled([
          activeCtx.settings.set("toolbar-collapsed", false),
          activeCtx.settings.set("toolbar-mobile-visible", true),
        ]);
      }
      toolbarHandle?.refresh();
    },
    onload(ctx: ModuleContext): void {
      activeCtx = ctx;
      disposers = [];
      disposers.push(ctx.events.on("file-changed", () => {}));

      ctx.views.register(
        "heading-word-count",
        (leaf) => new HeadingWordCountView(leaf as WorkspaceLeaf, { index: ctx.data.wordIndex, events: ctx.events }),
        "大纲字数",
      );

      // 搬迁件（M2-1）：业务代码与旧插件逐字节一致，只换宿主。
      // 第二个参数旧签名里是 plugin，实测这个视图一次都没读它，先给空对象占位；
      // 哪天有搬迁件真要用 plugin，必须在内核里开显式的桥，不许让它直接摸插件实例。
      ctx.views.register(
        "link-health-view",
        (leaf) => new LinkHealthView(leaf as WorkspaceLeaf, {}),
        "标题链接健康度",
      );

      // 搬迁件（M2-2）：作者汇总会读写自己的排序/筛选，还会跳转到具体行，
      // 所以它拿的是显式桥（设置映射 + 跳转能力），不是插件实例。
      // M2-9 修正：本批漏注 headingIndex —— 它的数据源就是标题索引
      // （getAllHeadings），桥里没有这一项就永远显示「0 篇」。已由冒烟闸门抓出。
      const bridge = (extra: Partial<Parameters<typeof createLegacyBridge>[0]> = {}) =>
        createLegacyBridge({
          get: (key) => ctx.settings.get(key),
          set: (key, value) => ctx.settings.set(key, value),
          getState: (key, fallback) => ctx.settings.state.get(key, fallback),
          setState: (key, value) => ctx.settings.state.set(key, value),
          openAt: (path, line) => ctx.navigate.openAt(path, line),
          openView: (viewId, opts) => ctx.navigate.openView(viewId, opts),
          ...extra,
        });

      // M3-53 / A2-2：03 的五个 CM6 扩展（编辑器内装饰）。
      //
      // 五个都吃「桥」当 plugin：书签标记要 `bookmarkStore` + `openBookmarkLineMenu`，
      // 重复标题要 `headingIndex`，其余三个只读 settings。
      // 注意桥的 settings 是按 LEGACY_SETTING_KEYS 动态代理的——**没有对应设置项就会抛错**，
      // 所以本批把 13 个装饰开关一起声明进了设置区（此前"有代码没设置"＝五个扩展一律走关闭分支）。
      //
      // 顺序照 legacy main.ts:444-464（书签 → 闪烁 → 字数 → 评分 → 重复）。
      const markBridge = bridge({
        services: { headingIndex: services.headingIndex, bookmarkStore: services.bookmarkStore },
        notice: (msg) => new Notice(msg),
        syncIgnored: (list) =>
          (
            services.headingIndex as unknown as
              | { setIgnoredTitlesFromHeadings?: (h: unknown[]) => void }
              | undefined
          )?.setIgnoredTitlesFromHeadings?.(list),
        // M3-59：编辑器里点收藏标题「⋯」/右键的菜单。此前这里是降级（跳走 + 开收藏视图），
        // 现在换成真菜单（移动/改名/别名/复制/阅读状态/取消收藏）。
        bookmarkLineMenu: (filePath, line, x, y, coreTitleHint) =>
          openBookmarkLineMenu(
            {
              isEnabled: () => Boolean(ctx.settings.get<boolean>("bookmarks-enabled")),
              store: services.bookmarkStore as never,
              index: services.headingIndex as never,
              notify: (msg) => new Notice(msg),
              promptText: (title, desc, initial) =>
                promptText(services.appPort as never, title, desc, initial),
              renameHeading: (bm: HeadingBookmark) =>
                renameBookmarkHeading(
                  {
                    app: services.appPort as unknown as App,
                    // 两个清洗设置键在新仓设置区还没声明（桥的代理会抛），
                    // 所以走 try/catch 退化到 legacy 默认值；将来补了设置自动生效。
                    readSetting: <T,>(key: string, fallback: T): T => {
                      try {
                        const v = (markBridge.settings as Record<string, unknown>)[key];
                        return (v ?? fallback) as T;
                      } catch {
                        return fallback;
                      }
                    },
                    notify: (msg) => new Notice(msg),
                    notifyStoreChanged: () => services.bookmarkStore.notifyChange(),
                    pushUndo: (label, run) => {
                      const entry = undoStack.push({ kind: "bookmark", label, run });
                      noticeWithUndo(label, entry.id);
                    },
                  },
                  bm,
                ),
              openAt: (path, at) => ctx.navigate.openAt(path, at),
            },
            filePath,
            line,
            x,
            y,
            coreTitleHint,
          ),
      });

      // M3-58：文档内「重复大纲」角标的动作面板。
      // 搬迁件里是 `plugin.openDuplicateLineMenu?.()` 软调用 —— 桥里没有这一项时
      // 可选链静默跳过，用户点「×N」角标毫无反应（视图冒烟照样全绿）。
      // 数据（标题索引 / 收藏库 / 忽略清单）全在仓内，所以这里挂的是真实现。
      (
        markBridge as unknown as {
          openDuplicateLineMenu: (filePath: string, line: number, x: number, y: number) => void;
        }
      ).openDuplicateLineMenu = (filePath, line, x, y) =>
        openDuplicateLineMenu(
          {
            isEnabled: () => Boolean(ctx.settings.get<boolean>("duplicate-show-marks")),
            idx: services.headingIndex as never,
            openAt: (path, at) => ctx.navigate.openAt(path, at),
            openBrowser: () => ctx.navigate.openView("heading-dup-browser"),
            isIgnored: (core) =>
              Boolean(
                (
                  services.headingIndex as unknown as
                    | { isIgnored?: (c: string) => boolean }
                    | undefined
                )?.isIgnored?.(core),
              ),
            ignore: (info: HeadingInfo) =>
              markBridge.ignoreHeading?.({
                coreTitle: info.coreTitle,
                original: info.original,
                filePath: info.filePath,
              }) ?? Promise.resolve(),
            unignore: (core) => markBridge.unignoreHeading?.(core) ?? Promise.resolve(),
            addBookmark: (info: HeadingInfo) =>
              (
                services.bookmarkStore as unknown as
                  | { addBookmark?: (spec: unknown, parentId?: string) => { ok: boolean; reason?: string } }
                  | undefined
              )?.addBookmark?.(
                {
                  filePath: info.filePath,
                  title: info.original || info.coreTitle,
                  coreTitle: info.coreTitle,
                  level: info.level,
                  line: info.position.startLine,
                  ancestorTitles: [],
                  contentFingerprint: "",
                  occurrence: 1,
                  wordCount: 0,
                },
                undefined,
              ) ?? { ok: false },
            notify: (msg) => new Notice(msg),
            refreshMarks: () => duplicateMark?.refresh(),
          },
          filePath,
          line,
          x,
          y,
        );
      if (services.editor) {
        const register = (extension: unknown) => services.editor!.registerEditorExtension(extension);
        const bookmarkMark = new BookmarkEditorMark(markBridge as never);
        disposers.push(() => bookmarkMark.destroy());
        register(bookmarkMark.createExtension()); // 收藏标题的行标记（四种笔触）
        register(flashExtension); // 跳转后 1.8s 整行高亮
        const headingCount = new HeadingCountMark(markBridge as never);
        register(headingCount.createExtension()); // 标题行尾 X / Y 字数小签
        const sectionScore = new SectionScoreMark(markBridge as never);
        register(sectionScore.createExtension()); // 章节评分档位徽标（默认关）
        const dupMark = new DuplicateHeadingMark(markBridge as never);
        register(dupMark.createExtension()); // 重复标题波形/底色
        duplicateMark = dupMark;
        disposers.push(() => dupMark.destroy());
        ctx.log("编辑器装饰已挂 5 组（书签标记 / 跳转闪烁 / 字数小签 / 章节评分 / 重复标题）");

        // 迁移 P0：旧 03「打开视图」命令。12 个视图在 M2 已注册，但 outline 此前没有
        // 命令端口，命令面板/快捷键里搜不到（见《功能全量清单与迁移核对》§3）。
        // 这里只做 旧命令 id → navigate.openView 的薄接线，不重写视图逻辑。
        // 刻意不恢复 legacy 默认热键：三插件合一后 Mod+Shift+O/T/B 等多有冲突，
        // 热键由用户在新插件按新命令 id 重设；旧插件 id 前缀不同，热键本也不会自动继承。
        if (typeof services.editor.registerCommand === "function") {
          const viewCommands: ReadonlyArray<readonly [id: string, name: string, viewId: string, tab?: string]> = [
            ["open-duplicate-browser", "重复大纲：打开体检中心 › 重复大纲浏览器", "workbench-outline-governance", "dup:headings"],
            ["open-books-center", "打开书籍文章中心（书籍大纲 / 作者汇总 / 短书籍）", BOOKS_CENTER_VIEW_TYPE],
            ["open-task-board", "打开任务中枢（重复标题任务）", "vault-changelog-task-center"],
            ["open-heading-bookmarks", "打开大纲收藏面板", "heading-bookmarks-view"],
            ["open-outline-board", "打开大纲看板（全库评分与分布）", "outline-board-view"],
            // P4-1（2026-12-17）：legacy 03 旧命令 id 的薄补齐——能力与视图都在仓，只差命令名
            ["open-author-summary", "打开作者汇总", "author-summary-view"],
            ["open-book-entries", "打开短书籍", "book-entry-view"],
            ["open-folder-outline", "打开书籍大纲视图", "folder-outline-view"],
            ["open-duplicate-tasks", "打开重复标题待办清单", "duplicate-task-board"],
          ];
          for (const [id, name, viewId, tab] of viewCommands) {
            services.editor.registerCommand({
              id,
              name,
              callback: () => {
                const side = viewId === BOOKS_CENTER_VIEW_TYPE ? "right" : undefined;
                void ctx.navigate.openView(viewId, { tab, side }).catch((error: unknown) => {
                  console.error(`[outline] 打开视图 ${viewId} 失败:`, error);
                });
              },
            });
          }
          ctx.log(`已补注册 ${viewCommands.length} 个视图打开命令（迁移 P0）`);
        }
      } else {
        ctx.log("编辑器装饰未挂：OutlineEditorPort 未注入（单测/冒烟环境属预期）");
      }

      ctx.views.register(
        "author-summary-view",
        (leaf) =>
          new AuthorSummaryView(
            leaf as WorkspaceLeaf,
            bridge({ services: { headingIndex: services.headingIndex } }),
          ),
        "作者汇总",
      );

      // 搬迁件（M2-3）：无意义链接体检。除设置外还问 plugin.manifest.id（备份目录按插件 id 分），
      // 桥里给的是新插件 id —— 备份会落到 `.obsidian/plugins/obsidian-workbench/`，
      // 与旧插件的历史备份不再同目录，这是合并的必然结果。
      ctx.views.register(
        "meaningless-link-view",
        (leaf) => new MeaninglessLinkView(leaf as WorkspaceLeaf, bridge()),
        "无意义链接体检",
      );

      // 搬迁件（M2-4）：短书籍。它除了设置还要两样外部东西：
      //   1. 标题索引（03 所有视图的共同底料）—— 由装配根造好注入；
      //   2. 插件目录里的忽略清单，以及读 01 插件的 events.json（只读 adapter）——
      //      同样由装配根造好，桥只转手，模块始终拿不到 App。
      ctx.views.register(
        "book-entry-view",
        (leaf) =>
          new BookEntryView(
            leaf as WorkspaceLeaf,
            bridge({
              services: {
                headingIndex: services.headingIndex,
                bookEntryIgnores: services.bookEntryIgnores,
              },
              adapter: services.adapter,
            }),
          ),
        "短书籍",
      );

      // 搬迁件（M2-5）：大纲收藏。它是第一个真正需要"活数据"的搬迁件 ——
      // 构造器第一句就是 plugin.bookmarkStore，直接存成 this.store，所以这一项必须在。
      // 它还给 plugin.bookmarkResolver 留了 `?.`：重定位那套服务本批没搬，
      // 于是"重新定位/问题条目"这些按钮静默失效，其余交互照常。功能缺口记账，不假装。
      ctx.views.register(
        "heading-bookmarks-view",
        (leaf) =>
          new BookmarkView(
            leaf as WorkspaceLeaf,
            bridge({
              services: {
                headingIndex: services.headingIndex,
                bookmarkStore: services.bookmarkStore,
              },
              openBookmarkImportJson,
            }),
          ),
        "大纲收藏",
      );

      // 收藏库的备份开关也是真设置（默认开、备份到仓库根），得把用户的选择同步给库
      services.bookmarkStore.syncBackupConfig(
        ctx.settings.get<boolean>(LEGACY_SETTING_KEYS.bookmarkBackupEnabled!) !== false,
        String(ctx.settings.get<string>(LEGACY_SETTING_KEYS.bookmarkBackupPath!) ?? "") ||
          "大纲收藏备份.md",
      );

      // 搬迁件（M2-6）：链接体检。它是个纯外壳 —— 一个视图两个页签，
      // 里面直接 new 出已搬的 LinkHealthView / MeaninglessLinkView 挂进去（legacy 原样）。
      // 因为内层用的是同一个 leaf 与同一个 plugin 对象，这里给的桥必须和上面两个视图一致，
      // 否则"从体检中心进去"和"从导航直接进去"看到的设置、折叠态会是两套。
      ctx.views.register(
        "link-checkup-view",
        (leaf) => new LinkCheckupView(leaf as WorkspaceLeaf, bridge()),
        "链接体检",
      );

      // 搬迁件（M2-7）：书籍大纲。它读三样：书库（文件夹当一本书）、标题索引、
      // 以及四个新设置键（书名/合集靠哪个属性识别、递归子文件夹、续读模式）。
      // 书库和收藏库一样"load 不发通知"，已在 services.ready() 里一起 await 过。
      ctx.views.register(
        "folder-outline-view",
        (leaf) =>
          new FolderOutlineView(
            leaf as WorkspaceLeaf,
            bridge({
              services: {
                headingIndex: services.headingIndex,
                folderBookStore: services.folderBookStore,
              },
            }),
          ),
        "书籍大纲",
      );

      // 融合 4（2026-12-17）：书籍中心 —— 书籍大纲 / 作者汇总 / 短书籍三页签外壳。
      // 旧三个视图类型仍注册（保留回退路径与旧命令/深链兼容），导航只留书籍中心一个入口。
      ctx.views.register(
        BOOKS_CENTER_VIEW_TYPE,
        (leaf) =>
          new BooksCenterView(leaf as WorkspaceLeaf, {
            createBooks: () =>
              new FolderOutlineView(
                leaf as WorkspaceLeaf,
                bridge({
                  services: {
                    headingIndex: services.headingIndex,
                    folderBookStore: services.folderBookStore,
                  },
                }),
              ),
            createAuthors: () =>
              new AuthorSummaryView(
                leaf as WorkspaceLeaf,
                bridge({ services: { headingIndex: services.headingIndex } }),
              ),
            createShort: () =>
              new BookEntryView(
                leaf as WorkspaceLeaf,
                bridge({
                  services: {
                    headingIndex: services.headingIndex,
                    bookEntryIgnores: services.bookEntryIgnores,
                  },
                  adapter: services.adapter,
                }),
              ),
          }),
        "书籍文章中心",
      );

      // 搬迁件（M2-8）：大纲看板 + 体检中心。
      // 两者都靠"下一步跳到某个视图"串成一条动线（看板 → 重复大纲 / 体检中心 → 链接体检），
      // 旧实现是 plugin.activateViewByType，现在走核心 navigate.openView（未注册的视图只记日志）。
      // 看板还读 `.repo-dashboard/events.json`，用的是桥给的那个只读 adapter 口子。
      ctx.views.register(
        "outline-board-view",
        (leaf) =>
          new OutlineBoardView(
            leaf as WorkspaceLeaf,
            bridge({ services: { headingIndex: services.headingIndex, wordIndex: services.wordIndex }, adapter: services.adapter }),
          ),
        "大纲看板",
      );

      ctx.views.register(
        "outline-health-center-view",
        // M2-10：体检查子系统签名写死 `collectHealthSources(plugin.app, ...)`，搬迁件不许改，
        // 于是装配根造一个 App 门面（services.appPort）递进来。
        (leaf) => new HealthCenterView(leaf as WorkspaceLeaf, bridge({ appPort: services.appPort })),
        "体检中心",
      );

      // 搬迁件（M2-11）：重复大纲 + 任务板。这两个视图对宿主是**无 ?. 的硬调用**，
      // 要 mergeExporter / taskManager / openDirectContentDiff / 忽略清单 / 报告 六样，
      // 而它们的实现全在旧主类里（搬不过来）—— 故由 diff-merge-host 逐句照抄旧 main.ts 顶替。
      //
      // 两个视图共用**同一个** host 实例：它们看的是同一份忽略清单、同一张任务表，
      // 各造一个会立刻分叉（忽略了一条，另一个还显示重复）。
      const hostBridge = bridge({ appPort: services.appPort });
      const host = new DiffMergeHost({
        app: services.appPort,
        headingIndex: services.headingIndex,
        settings: hostBridge.settings,
        saveSettings: () => hostBridge.saveSettings(),
        jumpToHeading: (path, line) => hostBridge.jumpToHeading(path, line),
        manifest: workbenchManifest(services.appPort.vault.configDir),
      });

      // P0（2026-12-22）：合一后 01 通过 `app.plugins.plugins["heading-duplicate-detector"]`
      // 拿到的是装配根装的别名 facade（就是这个 services 对象）。把 03 内部同一份任务表与
      // 收藏写入挂到 facade 上：中枢「超级大纲」安装态/待办、任务中枢重复标题待办、
      // 01 块菜单「收藏标题」三处此前都因 facade 缺这几项而恒失效。
      services.taskManager = host.taskManager;
      services.toggleBookmarkAt = (filePath, line) => toggleHeadingBookmarkAt(services, filePath, line);
      services.isBookmarkedAt = (filePath, line) => {
        try {
          const heading = services.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
          if (!heading) return false;
          return !!services.bookmarkStore.findByLocation(filePath, heading.coreTitle, line);
        } catch {
          return false;
        }
      };
      services.settings = {
        get bookmarksEnabled() {
          return Boolean(ctx.settings.get<boolean>("bookmarks-enabled"));
        },
      };

      ctx.views.register(
        "heading-dup-browser",
        (leaf) => new DuplicateBrowserView(leaf as WorkspaceLeaf, services.headingIndex, host),
        "重复大纲",
      );

      ctx.views.register(
        "duplicate-task-board",
        (leaf) => new TaskBoardView(leaf as WorkspaceLeaf, host as unknown as TaskBoardPlugin),
        "重复任务",
      );

      // 迁移 P1a：能力已在、只差命令入口的动作（旧 commands.ts 转发目标）。
      // 只接无需光标标题解析、不依赖未移植模态的；编辑器当前标题类（忽略/收藏/路标/TOC/
      // 规范化/章节导出/文档内替换）留 P1b，整块 UI（工具栏/悬浮大纲/跨文件替换）留 P2。
      const registerAction = services.editor?.registerCommand;
      if (registerAction) {
        const runGuarded = (id: string, fn: () => unknown): void => {
          void Promise.resolve()
            .then(fn)
            .catch((error: unknown) => {
              console.error(`[outline] 命令 ${id} 失败:`, error);
              new Notice(`操作失败：${id}（详情见控制台）`);
            });
        };
        const actions: ReadonlyArray<readonly [id: string, name: string, run: () => unknown]> = [
          ["rebuild-heading-index", "重建大纲索引", () => host.rebuildIndex().then(() => new Notice("大纲索引已重建。"))],
          ["show-all-duplicates", "生成重复大纲报告", () => host.showAllDuplicates()],
          ["export-html-report", "导出 HTML 重复报告", () => host.exportHtmlReport()],
          ["undo-last-merge", "撤销上一次合并（恢复到合并前）", () => host.mergeExporter.undoLastMerge()],
          // 体检视图 onOpen 首次无结果会自动 scan；已有结果时保留滚动/勾选，强制重扫用视图内按钮。
          ["check-link-health", "链接体检：标题链接（[[笔记#标题]] 锚点）", () => ctx.navigate.openView("link-checkup-view")],
          ["check-meaningless-links", "链接体检：无意义链接（死链 / 页码 / 空文字）", () => ctx.navigate.openView("meaningless-link-view")],
          ["check-outline-health", "章节健康度体检（空章节/跳级/过深/占比失衡）", () => ctx.navigate.openView("workbench-outline-governance", { tab: "quality:overview" })],
          ["search-heading-duplicate", "搜索大纲是否重复（打开重复大纲浏览器）", () => ctx.navigate.openView("workbench-outline-governance", { tab: "dup:headings" })],
          // 旧 id 薄映射（2027-01-02）：能力已在对应视图，仅补命令入口避免旧快捷键失效
          ["open-health-center", "打开体检中心（章节健康与质量治理）", () => ctx.navigate.openView("workbench-outline-governance", { tab: "quality:overview" })],
          ["global-merge-preview", "全局合并去重预览（打开重复大纲）", () => ctx.navigate.openView("workbench-outline-governance", { tab: "dup:headings" })],
          ["scan-all-duplicates", "全库体检：扫描全部重复标题", () => host.showAllDuplicates()],
        ];
        for (const [id, name, run] of actions) {
          registerAction({ id, name, callback: () => runGuarded(id, run) });
        }
        ctx.log(`已补注册 ${actions.length} 个动作命令（迁移 P1a）`);
      }

      // 迁移 P1b：需要编辑器光标 / 写当前笔记 / 真模态的命令。
      // 旧实现见 legacy/03 main.ts：ignoreAtCursor、toggleBookmarkAt、
      // insertReadingWaypoint、checkCurrentFileDuplicates、
      // toggleCurrentFolderBook、openFolderBookManager。
      if (registerAction) {
        const runAsync = (id: string, fn: () => unknown): void => {
          void Promise.resolve()
            .then(fn)
            .catch((error: unknown) => {
              console.error(`[outline] 命令 ${id} 失败:`, error);
              const msg = error instanceof Error ? error.message : String(error);
              new Notice(`操作失败：${id}（${msg}）`, 8000);
            });
        };
        const runEditor = (
          id: string,
          editorUnknown: unknown,
          viewUnknown: unknown,
          fn: (editor: Editor, view: MarkdownView) => void | Promise<void>,
        ): void => runAsync(id, () => fn(editorUnknown as Editor, viewUnknown as MarkdownView));
        type ActiveFileLike = { path: string; parent?: { path: string } | null };

        // P4-4：补回旧 03 的大纲目录（TOC）插入/更新/删除能力（纯函数已从 legacy outline-toc 搬入）
        registerAction({
          id: "insert-outline-toc",
          name: "插入 / 更新大纲目录",
          editorCallback: (editor, view) =>
            runEditor("insert-outline-toc", editor, view, async (_ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              try {
                const result = await insertOrUpdateToc(services.appPort as unknown as App, file, 3);
                if (result.mode === "unchanged") {
                  new Notice("当前笔记在 H1~H3 范围内没有标题，未生成目录。");
                  return;
                }
                new Notice(
                  result.mode === "updated"
                    ? `已更新大纲目录（${result.count} 项）`
                    : `已插入大纲目录（${result.count} 项）`,
                );
              } catch (e) {
                console.error("[outline-toc] 生成目录失败:", e);
                new Notice("生成大纲目录失败，详情见控制台。");
              }
            }),
        });

        registerAction({
          id: "remove-outline-toc",
          name: "删除大纲目录",
          editorCallback: (editor, view) =>
            runEditor("remove-outline-toc", editor, view, async (_ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              try {
                const removed = await removeToc(services.appPort as unknown as App, file);
                new Notice(removed ? "已删除大纲目录。" : "当前笔记没有大纲目录。");
              } catch (e) {
                console.error("[outline-toc] 删除目录失败:", e);
                new Notice("删除大纲目录失败，详情见控制台。");
              }
            }),
        });

        // P4-4 补接：文档内批量替换（从旧 03 的 DocReplaceModal 搬回）。
        // 保护 frontmatter / callout / 高亮块整块含 ^锚点；预览每行可点「定位」跳到正文。
        registerAction({
          id: "replace-in-doc",
          name: "文档内批量替换",
          editorCallback: (editor, view) =>
            runEditor("replace-in-doc", editor, view, async (_ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              const DEFAULT_EXCLUSIONS = "!\nline:> [!highlight\nline:%%ht:";
              const exclusions =
                ctx.settings.get<string>(LEGACY_SETTING_KEYS.replaceExclusions!) ||
                DEFAULT_EXCLUSIONS;
              if (!services.openDocReplaceModal) {
                new Notice("文档内批量替换当前不可用（装配根未注入模态入口）");
                return;
              }
              services.openDocReplaceModal(file.path, exclusions);
            }),
        });

        // 跨文件批量替换（旧 03 MultiFileReplaceModal 迁回）：默认干跑统计 → 逐文件/逐行勾选 →
        // 二次确认 → 原文备份 + 可整批撤销；保护规则与文档内替换共用 replace-core。
        registerAction({
          id: "replace-in-files",
          name: "跨文件批量替换",
          callback: () => {
            const DEFAULT_EXCLUSIONS = "!\nline:> [!highlight\nline:%%ht:";
            const exclusions =
              ctx.settings.get<string>(LEGACY_SETTING_KEYS.replaceExclusions!) || DEFAULT_EXCLUSIONS;
            if (!services.openMultiReplaceModal) {
              new Notice("跨文件批量替换当前不可用（装配根未注入模态入口）");
              return;
            }
            services.openMultiReplaceModal(exclusions);
          },
        });

        // 作者分隔符规范化（旧 AuthorNormalizeModal 迁回）：全库扫描，逐条勾选后应用。
        registerAction({
          id: "normalize-author-separators",
          name: "规范化作者分隔符（：/空格 → |）",
          callback: () => {
            if (!services.openAuthorNormalizeModal) {
              new Notice("规范化作者分隔符当前不可用（装配根未注入模态入口）");
              return;
            }
            services.openAuthorNormalizeModal();
          },
        });

        // 从 Obsidian 原生书签导入大纲收藏（旧 bookmark-import.ts 迁回）：纯增量，不删已有收藏。
        registerAction({
          id: "bookmark-import-native",
          name: "从 Obsidian 书签导入大纲收藏",
          callback: () => {
            void (async () => {
              if (services.settings?.bookmarksEnabled === false) {
                new Notice("请先在设置中开启「书签 · 启用」");
                return;
              }
              try {
                const modeRaw = ctx.settings.get<string>(LEGACY_SETTING_KEYS.wordCountMode!) || "chinese";
                const wordCountMode = modeRaw === "english" ? "english" : "chinese";
                const res = await runNativeBookmarkImport({
                  store: services.bookmarkStore,
                  headingIndex: services.headingIndex,
                  configDir: services.appPort.vault.configDir || ".obsidian",
                  readConfigFile: (path) => services.adapter.read(path),
                  wordCountMode,
                });
                new Notice(res.message, res.ok ? undefined : 7000);
              } catch (e) {
                console.error("[bookmark-import-native] 导入失败:", e);
                new Notice("从 Obsidian 书签导入失败，详情见控制台。", 7000);
              }
            })();
          },
        });

        // 恢复被 × 隐藏的当前文档重复提醒横幅（旧 docBanner.resetDismiss 迁回）。
        registerAction({
          id: "show-doc-banner",
          name: "显示当前文档内重复提醒横幅",
          callback: () => {
            if (!duplicateMark) {
              new Notice("重复提醒横幅尚未就绪");
              return;
            }
            duplicateMark.resetBannerDismiss();
          },
        });

        // P4-4 补接：局部大纲导出（旧 03 runExportSection）。只读源笔记、只新建目标笔记，
        // 命令面板与悬浮大纲浮层共用同一个入口（浮层经 ftocHost.runExportSection 走到这里）。
        registerAction({
          id: "export-section",
          name: "导出当前章节为新笔记",
          editorCallback: (editor, view) =>
            runEditor("export-section", editor, view, async (ed, mdView) => {
              await exportSectionAtCursor(services.appPort as unknown as App, ed, mdView);
            }),
        });
        // 旧命令 id 别名：旧快捷键/宏/外部调用仍认 export-heading-section
        registerAction({
          id: "export-heading-section",
          name: "导出当前大纲章节为 Markdown（旧命令别名）",
          editorCallback: (editor, view) =>
            runEditor("export-heading-section", editor, view, async (ed, mdView) => {
              await exportSectionAtCursor(services.appPort as unknown as App, ed, mdView);
            }),
        });

        registerAction({
          id: "ignore-heading-at-cursor",
          name: "忽略当前标题（不再标记为重复）",
          editorCallback: (editor, view) =>
            runEditor("ignore-heading-at-cursor", editor, view, async (ed, mdView) => {
              const file = mdView.file;
              if (!file) return;
              const heading = services.headingIndex.getHeadingAtCursor(file.path, ed.getCursor().line);
              if (!heading) {
                new Notice("请将光标放在标题行上。");
                return;
              }
              const core = heading.coreTitle;
              // 提前判重：host.ignoreHeading 在已忽略时只提示不写入，不能给那次空操作压撤销栈
              if (services.headingIndex.isIgnored(core)) {
                new Notice("此标题已经被忽略了。");
                return;
              }
              await host.ignoreHeading(heading);
              undoStack.push({
                kind: "ignore",
                label: `忽略「${heading.original || core}」`,
                run: async () => {
                  await host.unignoreHeading(core);
                  return true;
                },
              });
            }),
        });

        registerAction({
          id: "toggle-heading-bookmark",
          name: "收藏 / 取消收藏当前标题",
          editorCallback: (editor, view) =>
            runEditor("toggle-heading-bookmark", editor, view, async (ed, mdView) => {
              const file = mdView.file;
              if (!file) return;
              await toggleHeadingBookmarkAt(services, file.path, ed.getCursor().line);
            }),
        });

        // 旧命令 tag-heading-time 恢复：与悬浮大纲菜单共用 promptHeadingTimeForActive
        registerAction({
          id: "tag-heading-time",
          name: "给当前大纲打时间标记（在悬浮大纲中显示）",
          editorCallback: (editor, view) =>
            runEditor("tag-heading-time", editor, view, async (ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              const heading = services.headingIndex.getHeadingAtCursorForBookmark(
                file.path,
                ed.getCursor().line,
              );
              if (!heading) {
                new Notice("请将光标放在标题行上。");
                return;
              }
              await promptHeadingTimeForActive(services, {
                line: heading.position.startLine,
                text: heading.original || heading.coreTitle,
              });
            }),
        });

        // 旧命令 clean-time-tags 恢复：清理当前文档中上一行已不是标题的孤儿 %%ht:…%% 行
        registerAction({
          id: "clean-time-tags",
          name: "清理当前文档残留的时间标记",
          editorCallback: (editor, view) =>
            runEditor("clean-time-tags", editor, view, async (_ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              const raw = String(await services.appPort.vault.cachedRead(file as never));
              const lines = raw.split("\n");
              const orphans = findOrphanTimeTagLines(lines);
              if (orphans.length === 0) {
                new Notice("当前文档没有残留的时间标记");
                return;
              }
              new ConfirmModal(
                mdView.app,
                "清理残留时间标记",
                `将删除《${file.basename}》中 ${orphans.length} 行孤儿时间标记（其上方已不是标题）。`,
                `清理 ${orphans.length} 行`,
                false,
                () => {
                  void (async () => {
                    try {
                      const latest = String(await services.appPort.vault.cachedRead(file as never));
                      const latestLines = latest.split("\n");
                      const targets = findOrphanTimeTagLines(latestLines);
                      if (targets.length === 0) {
                        new Notice("残留时间标记已被清理");
                        return;
                      }
                      const next = removeLinesAt(latestLines, targets);
                      await services.appPort.vault.modify(file as never, next.join("\n"));
                      for (const ln of [...targets].sort((a, b) => b - a)) {
                        services.bookmarkStore.shiftLines(file.path, ln, -1);
                      }
                      services.bookmarkStore.notifyChange();
                      new Notice(`已清理 ${targets.length} 行残留时间标记`);
                    } catch (e) {
                      console.error("[HDD] 清理残留时间标记失败:", e);
                      new Notice("清理残留时间标记失败，详情见控制台。");
                    }
                  })();
                },
              ).open();
            }),
        });

        // 2027-01-02 审计补齐：旧命令 compare-heading-content 从未迁入，
        // 悬浮大纲「与同名标题对比（Diff）」仍按旧插件前缀调用 → 升级桥接后查无此命令。
        // 复用已在仓的 DiffMergeHost.openDirectContentDiff（与重复大纲浏览器同一套 DiffModal），不重写 diff。
        const runHeadingDiff = (editor: unknown, view: unknown): void => {
          runEditor("compare-heading-content", editor, view, async (ed, mdView) => {
            const file = mdView.file;
            if (!file) {
              new Notice("请先打开一个文件");
              return;
            }
            const heading = services.headingIndex.getHeadingAtCursor(file.path, ed.getCursor().line);
            if (!heading) {
              new Notice("请将光标放在标题行上。");
              return;
            }
            const allRelated = services.headingIndex.getAllRelated(heading.coreTitle);
            const others = allRelated.filter(
              (h) => !(h.filePath === file.path && h.position.startLine === heading.position.startLine),
            );
            if (others.length === 0) {
              new Notice("没有找到与此标题重复或相似的标题。");
              return;
            }
            // openDirectContentDiff 以 infos[0] 为左侧基准：本地标题必须排第一位
            await host.openDirectContentDiff([heading, ...others]);
          });
        };
        registerAction({
          id: "compare-heading-content",
          name: "对比大纲内容（Diff）",
          editorCallback: (editor, view) => runHeadingDiff(editor, view),
        });
        // 旧命令 id 别名：与重复大纲浏览器同一套 DiffModal（支持合并）
        registerAction({
          id: "merge-duplicate-headings",
          name: "合并重复大纲内容（对比并合并）",
          editorCallback: (editor, view) => runHeadingDiff(editor, view),
        });
        // 旧命令 normalize-headings 补回：复用 heading-normalize 纯函数 + 新弹窗
        registerAction({
          id: "normalize-headings",
          name: "标题规范化（清理副本后缀/多余空白）",
          editorCallback: (editor, view) =>
            runEditor("normalize-headings", editor, view, async (_ed, mdView) => {
              openHeadingNormalizeModal(mdView);
            }),
        });

        registerAction({
          id: "insert-reading-waypoint",
          name: "在光标下一行插入阅读路标",
          editorCallback: (editor, view) =>
            runEditor("insert-reading-waypoint", editor, view, async (ed, mdView) => {
              const file = mdView.file;
              if (!file) {
                new Notice("请先在笔记里点一下要打路标的位置");
                return;
              }
              const text = await promptText(
                services.appPort as never,
                "插入阅读路标",
                "（可留空）写一句当时的感受…",
                "",
              );
              if (text === null) return;
              const atLine = ed.getCursor().line;
              const raw = await services.appPort.vault.cachedRead(file as never);
              const { lines, insertedAt } = insertLineAfter(
                String(raw).split("\n"),
                atLine,
                buildWaypointLine(Date.now(), text, "visible"),
              );
              await services.appPort.vault.modify(file as never, lines.join("\n"));
              // 插入一行后，其下方收藏行号整体 +1，必须补偿，否则集体错位
              services.bookmarkStore.shiftLines(file.path, atLine + 1, 1);
              ed.setCursor({ line: insertedAt, ch: (lines[insertedAt] ?? "").length });
              new Notice("已插入阅读路标");
            }),
        });

        registerAction({
          id: "check-current-file-duplicates",
          name: "检查当前文件的重复标题",
          callback: () =>
            runAsync("check-current-file-duplicates", async () => {
              const file = services.appPort.workspace.getActiveFile() as ActiveFileLike | null;
              if (!file) {
                new Notice("请先打开一个文件");
                return;
              }
              const headings = services.headingIndex.getFileHeadings(file.path);
              if (headings.length === 0) {
                new Notice("当前文件没有标题。");
                return;
              }
              let exact = 0;
              let similar = 0;
              for (const h of headings) {
                const status = services.headingIndex.getDuplicateStatus(h.coreTitle);
                if (status === "exact") exact += 1;
                else if (status === "similar") similar += 1;
              }
              new Notice(`当前文件：${exact} 个完全重复标题，${similar} 个相似标题。`);
            }),
        });

        registerAction({
          id: "toggle-folder-book",
          name: "收藏 / 取消收藏当前文件所在文件夹（书库）",
          callback: () =>
            runAsync("toggle-folder-book", async () => {
              const file = services.appPort.workspace.getActiveFile() as ActiveFileLike | null;
              if (!file) {
                new Notice("请先打开一篇笔记，再收藏它所在的文件夹。");
                return;
              }
              const folderPath = file.parent?.path ?? "/";
              const existing = services.folderBookStore.findByPath(folderPath);
              if (existing) {
                services.folderBookStore.remove(existing.id);
                await services.folderBookStore.saveNow();
                new Notice(`已取消收藏「${existing.name}」（笔记未受影响）`);
                return;
              }
              const book = services.folderBookStore.add({ folderPath, recursive: false });
              await services.folderBookStore.saveNow();
              new Notice(`已收藏为书：${book.name}`);
              openBooksCenterTab("books");
              await ctx.navigate.openView(BOOKS_CENTER_VIEW_TYPE, { side: "right" });
            }),
        });

        registerAction({
          id: "import-outline-bookmarks-backup",
          name: "从 JSON 备份回导大纲收藏",
          callback: () => runAsync("import-outline-bookmarks-backup", () => openBookmarkImportJson()),
        });

        if (services.openFolderBookManager) {
          const openManager = services.openFolderBookManager;
          registerAction({
            id: "manage-folder-books",
            name: "管理书库（重命名 / 包含子文件夹 / 移除）",
            callback: () => runAsync("manage-folder-books", () => openManager()),
          });
        }

        // 统一撤销：只撤 undoStack 内的忽略 / 新增收藏 / 重命名。
        // 合并保留专属 undo-last-merge（mtime 校验 + 备份恢复），替换保留模态内 undo，刻意不并入。
        registerAction({
          id: "undo-last-action",
          name: "撤销上一次操作（忽略 / 收藏 / 重命名）",
          callback: () =>
            runAsync("undo-last-action", async () => {
              const result = await undoStack.undoLast();
              if (!result.ok) {
                new Notice(result.reason === "empty" ? "没有可撤销的操作。" : "撤销失败，请重试。");
              }
            }),
        });

        // 旧命令 outline-evolution 恢复（2027-01-02）：只读对比历史快照与当前正文结构。
        registerAction({
          id: "outline-evolution",
          name: "演化史 · 当前笔记",
          callback: () =>
            runAsync("outline-evolution", async () => {
              const file = services.appPort.workspace.getActiveFile() as ActiveFileLike | null;
              if (!file) {
                new Notice("请先打开一篇笔记，再查看它的大纲演化史。");
                return;
              }
              if (!services.openEvolutionReport) {
                new Notice("大纲演化史当前不可用（装配根未注入模态入口）");
                return;
              }
              services.openEvolutionReport(file.path);
            }),
        });

        // 轻量类成书体检（2027-01-02）：完整成书体检暂缓，只做跨篇大纲重复/相近检查，
        // 服务于长篇创作时避免在不同章节重复写入类似大纲。
        registerAction({
          id: "outline-duplicate-check",
          name: "类成书体检 · 跨篇大纲重复（当前文件夹）",
          callback: () =>
            runAsync("outline-duplicate-check", async () => {
              const file = services.appPort.workspace.getActiveFile() as ActiveFileLike | null;
              if (!file) {
                new Notice("请先打开一篇笔记，再检查它所在文件夹的跨篇大纲重复。");
                return;
              }
              if (!services.openOutlineDupCheckModal) {
                new Notice("类成书体检当前不可用（装配根未注入模态入口）");
                return;
              }
              services.openOutlineDupCheckModal(file.path);
            }),
        });

        ctx.log("已补注册编辑器/书库/撤销命令（迁移 P1b+P1c）");
      }

      // P2-1 编辑工具栏：只挂 Markdown 笔记页。开关 / 折叠 / 移动端可见已升为设置区声明项
      // （设置页可见可改）；命令序列仍是可变数组，继续留在 state 桶，由自定义面板维护。
      if (services.startEditorToolbar) {
        const toolbarWrites = new Set<Promise<void>>();
        const rememberWrite = (p: Promise<void>): void => {
          toolbarWrites.add(p);
          p.catch(() => undefined).finally(() => toolbarWrites.delete(p));
        };
        // 旧版把三个开关存在 state 桶；首次加载若无新设置键就静默搬过来，避免升级后丢状态。
        for (const key of ["toolbar-enabled", "toolbar-collapsed", "toolbar-mobile-visible"] as const) {
          const persisted = ctx.settings.has ? ctx.settings.has(key) : true;
          if (persisted) continue;
          const legacy = ctx.settings.state.get<boolean | undefined>(key, undefined);
          if (typeof legacy === "boolean") rememberWrite(ctx.settings.set(key, legacy));
        }
        const toolbarHost: EditorToolbarSettingsHost = {
          settings: {
            get editorToolbarEnabled() {
              return ctx.settings.get<boolean>("toolbar-enabled") === true;
            },
            set editorToolbarEnabled(v) {
              rememberWrite(ctx.settings.set("toolbar-enabled", v));
            },
            get editorToolbarCollapsed() {
              return ctx.settings.get<boolean>("toolbar-collapsed") === true;
            },
            set editorToolbarCollapsed(v) {
              rememberWrite(ctx.settings.set("toolbar-collapsed", v));
            },
            get editorToolbarMobileVisible() {
              return ctx.settings.get<boolean>("toolbar-mobile-visible") === true;
            },
            set editorToolbarMobileVisible(v) {
              rememberWrite(ctx.settings.set("toolbar-mobile-visible", v));
            },
            get editorToolbarCommands() {
              return sanitizeToolbarCommands(ctx.settings.state.get<unknown>("toolbar-commands", []));
            },
            set editorToolbarCommands(commands) {
              rememberWrite(ctx.settings.state.set("toolbar-commands", sanitizeToolbarCommands(commands)));
            },
          },
          saveSettings: async () => {
            await Promise.allSettled([...toolbarWrites]);
          },
        };
        toolbarHandle = services.startEditorToolbar(toolbarHost);
        disposers.push(() => {
          toolbarHandle?.destroy();
          toolbarHandle = null;
        });
        services.editor?.registerCommand?.({
          id: "toggle-editor-toolbar",
          name: "编辑工具栏：收起 / 展开",
          callback: () => toolbarHandle?.toggle(),
        });
        services.editor?.registerCommand?.({
          id: "customize-editor-toolbar",
          name: "编辑工具栏：自定义按钮与排序",
          callback: () => toolbarHandle?.customize(),
        });
        ctx.log("编辑工具栏已挂载（迁移 P2-1 + P2-1b 自定义面板）");
      }

      // P2-2 悬浮大纲：浮层直接改 settings 散字段，故用可变对象承载、save 时整体入状态桶。
      // 章节评分 / 规范化 / 章节导出 / 时间标记弹窗等子动作本批未迁，装配根不注入可选回调，
      // 浮层按 host 可选成员自行降级，不产生点了没反应的死按钮。
      if (services.startFloatingToc) {
        const ftocWrites = new Set<Promise<void>>();
        const ftocSettings = {
          ...FLOATING_TOC_DEFAULTS,
          ...(ctx.settings.state.get<Partial<FloatingTocSettings>>("floating-toc", {}) ?? {}),
        } as FloatingTocSettings;
        const persistFtoc = (): void => {
          const p = ctx.settings.state.set("floating-toc", { ...ftocSettings });
          ftocWrites.add(p);
          p.catch(() => undefined).finally(() => ftocWrites.delete(p));
        };
        const ftocHost: FloatingTocSettingsHost = {
          settings: ftocSettings,
          saveSettings: async () => {
            persistFtoc();
            await Promise.allSettled([...ftocWrites]);
          },
          headingIndex: services.headingIndex,
          bookmarkStore: services.bookmarkStore,
          toggleBookmarkAt: (filePath, line) => toggleHeadingBookmarkAt(services, filePath, line),
          addBookmarkAtGroup: (filePath, line, groupId) => {
            if (ctx.settings.get<boolean>("bookmarks-enabled") === false) return Promise.resolve("skipped");
            return addHeadingBookmarkAtGroup(services, filePath, line, groupId);
          },
          openWordCountView: () => {
            void ctx.navigate.openView("outline-board-view").catch((error: unknown) => {
              console.error("[outline] 打开大纲看板失败:", error);
            });
          },
          runNormalizeHeadings: async (view) => {
            openHeadingNormalizeModal(view);
          },
          promptHeadingTime: async (target) => {
            await promptHeadingTimeForActive(services, target);
          },
          // 2026-12-24 豆包工作：接入章节评分/不相关（与看板、体检共用同一写回器，标题行尾 ★ 单真源）
          sectionReview: {
            async setScore(filePath: string, line: number, title: string, score: number | "exclude" | null) {
              const app = services.appPort as unknown as App;
              const res =
                score === "exclude"
                  ? await toggleHeadingIrrelevant(app, filePath, line, title)
                  : await setHeadingScore(app, filePath, line, score, title);
              return res.ok;
            },
            isIrrelevant(filePath: string, title: string, nth: number) {
              const app = services.appPort as unknown as App;
              const file = app.vault.getAbstractFileByPath(filePath) as TFile | null;
              if (!file) return false;
              const cache = app.metadataCache.getFileCache(file);
              const want = stripScoreMark(title || "").trim();
              let seen = 0;
              for (const h of cache?.headings ?? []) {
                if (stripScoreMark(h.heading || "").trim() !== want) continue;
                seen++;
                if (seen === Math.max(1, nth || 1)) return isExcludedMark(h.heading || "");
              }
              return false;
            },
            toggleIrrelevant(filePath: string, title: string, nth: number) {
              const app = services.appPort as unknown as App;
              const file = app.vault.getAbstractFileByPath(filePath) as TFile | null;
              if (!file) return;
              const cache = app.metadataCache.getFileCache(file);
              const want = stripScoreMark(title || "").trim();
              let seen = 0;
              for (const h of cache?.headings ?? []) {
                if (stripScoreMark(h.heading || "").trim() !== want) continue;
                seen++;
                if (seen === Math.max(1, nth || 1)) {
                  const line = h.position?.start?.line ?? -1;
                  if (line >= 0) void toggleHeadingIrrelevant(app, filePath, line, title);
                  return;
                }
              }
            },
          },
          // P4-4 补接：章节导出。纯函数在 ports/03/section-export.ts，这里注入执行面。
          runExportSection: (editor, view) =>
            exportSectionAtCursor(services.appPort as unknown as App, editor as Editor, view as MarkdownView),
        };
        const ftocHandle = services.startFloatingToc(ftocHost);
        disposers.push(() => ftocHandle.destroy());
        services.editor?.registerCommand?.({
          id: "toggle-floating-toc",
          name: "悬浮大纲：显示 / 隐藏",
          callback: () => {
            void ftocHandle.toggle();
          },
        });
        ctx.log("悬浮大纲主链路已挂载（迁移 P2-2：跟随/层级/进度/收藏角标；分组收藏/时间弹窗/规范化/字数概览已接齐）");
      }

      // 标题索引是这套视图的地基：先整建一次，之后靠文件变动补建
      const started = Date.now();
      void services.headingIndex
        .buildFull()
        .then(() => ctx.log(`标题索引就绪 · ${Date.now() - started}ms · ${services.headingIndex.getAllHeadings().length} 条标题`))
        .catch((error) => ctx.log(`标题索引建立失败：${error instanceof Error ? error.message : String(error)}`));

      let indexQueued = false;
      disposers.push(
        ctx.events.on("file-changed", () => {
          // 防抖：一次批量改文件不该触发十几次补建
          if (indexQueued) return;
          indexQueued = true;
          setTimeout(() => {
            indexQueued = false;
            void services.headingIndex.indexMissingCandidateFiles().catch(() => undefined);
          }, 800);
        }),
      );

      ctx.log("模块壳就位 · 03 的 12 个视图已全部注册（含 M2-11 重复大纲与任务板）");
    },
    onunload(): void {
      activeCtx = null;
      for (const off of disposers) off();
      disposers = [];
      // 两个库都有写盘防抖，卸载时不 flush 会丢掉最后几秒的改动
      void services.bookmarkStore.saveNow().catch(() => undefined);
      void services.folderBookStore.saveNow().catch(() => undefined);
    },
  };
}
