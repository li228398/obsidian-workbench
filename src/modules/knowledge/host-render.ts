// 02 高亮块 · 装配层「文档内渲染」域（M3-52 / A2-1）
//
// 为什么单独一域：`components/MarkdownProcessors.ts`（27.2KB）是 02 的**唯一**渲染入口——
// 它在阅读/实时预览的 markdown post processor 里给 `[!highlight-*]` callout 注入
// 复制键 / 更多菜单 / 创建时间+字数小条 / 被引用角标 / 点击委派到侧栏，
// 并且**顺手把内联元数据 token 从正文里删掉**（`[title:: …]` 这类，见原件注释：
// 历史块把标题写成内联字段、与正文被 Obsidian 合并进同一段落，整段隐藏会吞正文）。
//
// 它自己写的是 `plugin:any`，把 11 个私有方法转发回 host。M3-52 之前 host 上没有这些方法，
// 于是这个文件虽然搬进来了也注册不了——「皮肤已搬、渲染管线没搬 = 有壳无骨」指的就是这里。
//
// 本域只做一件事：把那些 `plugin.xxx` 补齐，语义逐句照 legacy `main.tsx`，
// 差异只在「拿 App / 拿 blocks / 打开视图」的方式（走门面与 navigate，不持真 App）。

import { Notice, TFile, normalizePath, type App } from "obsidian";
import type { KnowledgeAppPort, KnowledgeEditorPort } from "./public.ts";
import type { HighlightBlock, PluginSettings } from "./ports/02/types.ts";
import { recordDiagnostic } from "./ports/02/services/diagnosticService.ts";
import {
  getEditorForCallout,
  getEditorForPath,
  resolveAnchorIdByReadingFile,
  resolveCalloutBlockId as locResolveCalloutBlockId,
  resolveFileFromCalloutEl,
  type LocatorDiag,
  type PosDiagState,
} from "./ports/02/services/locationService.ts";
import {
  findBlockFileAnywhere,
  findCalloutRangeInFile,
} from "./ports/02/services/scanService.ts";
import { withFileWriteLock } from "./ports/02/core/fileLock.ts";
import { countCalloutWords } from "./ports/02/utils/calloutWordCount.ts";

/** 渲染域要从宿主拿的东西（全是取值函数，不持快照——blocks 每次重扫都会换数组） */
export interface RenderHostDeps {
  readonly app: KnowledgeAppPort;
  getBlocks(): HighlightBlock[];
  getSettings(): PluginSettings;
  log(message: string): void;
  /** 重新加载块（unwrapCallout 收尾用；legacy 是 scanBlocks） */
  reloadBlocks(): Promise<void>;
  /** 打开已注册视图（locateBlockToView / openReferenceViewForBlock 用） */
  openView(viewId: string): void;
  /** 打开块编辑模态——合一未搬 EditBlockModal，宿主给的是「定位到笔记」降级 */
  editBlock(blockId: string): Promise<void>;
  /** 编辑器侧注册通道（缺省时渲染管线整条不挂，单测/冒烟不必造 Plugin） */
  getEditorPort(): KnowledgeEditorPort | null;
  /** 主题模板选择器要的写面（host 已接，缺省时本域只提示不弹窗） */
  createTheme?(
    name: string,
    color: string,
    templateId?: number,
  ): Promise<{ success: boolean; message: string }>;
  updateThemeColor?(name: string, color: string): Promise<{ success: boolean; message: string }>;
  updateThemeSkin?(name: string, scope: "view" | "doc", skinId: number | null): Promise<void>;
  retitleCalloutTheme?(blockId: string, newTheme: string, silent?: boolean): Promise<void>;
  refreshViews?(): Promise<void>;
}

/** 渲染域补到 host 上的成员（MarkdownProcessors 里 `plugin.xxx` 的逐个对应） */
export interface RenderHostMembers {
  registerMarkdownPostProcessor(cb: (el: HTMLElement, ctx: unknown) => void): void;
  registerEvent(ref: unknown): void;
  resolveCalloutBlockId(
    callout: HTMLElement,
    context?: unknown,
  ): { id: string | null; calloutLine: number | null };
  resolveAnchorIdByReadingFile(
    filePath: string,
    calloutLine: number | null,
    range?: number,
  ): Promise<string | null>;
  ensureCalloutMeta(callout: HTMLElement, blockId: string): void;
  updateRefBadge(metaEl: HTMLElement, blockId: string): void;
  resolveFileFromCalloutEl(calloutEl: HTMLElement): TFile | null;
  resolveBlockFromCalloutDom(calloutEl: HTMLElement): HighlightBlock | null;
  createFallbackBlockFromCallout(calloutEl: HTMLElement, blockId: string): HighlightBlock;
  findCalloutRangeInFile(
    lines: string[],
    blockId: string,
  ): { calloutStart: number; calloutEnd: number };
  findBlockFileAnywhere(
    blockId: string,
  ): Promise<{ file: TFile; range: { calloutStart: number; calloutEnd: number } } | null>;
  unwrapCallout(blockId: string, calloutEl?: HTMLElement): Promise<void>;
  locateBlockToView(blockId: string, target: "sidebar" | "flomo"): Promise<boolean>;
  openReferenceViewForBlock(blockId: string): Promise<void>;
  showEditModal(block: HighlightBlock): void;
  showThemeTemplateModal(block: HighlightBlock): void;
  setSafeTimeout(fn: () => void, ms: number): number;
  scanBlocks(): Promise<void>;
  pushPosDiagError(file: string, line: number | null, text: string): void;
  /**
   * legacy `main.tsx#recalibrateRenderedCallouts`：遍历已渲染 callout，
   * 按源文件真实 `^hl-` 锚点重校准 `dataset.blockId`，修「多 callout 一律定位到第一个块」。
   * 只改 DOM 上的 id 与元数据小条，不碰 blocks / 缓存。
   */
  recalibrateRenderedCallouts(targetPath?: string): Promise<number>;
  /** 定位诊断计数快照（legacy `_posDiag`；错误明细由 recordDiagnostic 落在日志） */
  getPosDiagSnapshot(): PosDiagState;
  /** 定位失败明细（legacy `_posDiagErrors`，诊断面板点行跳文档用；只留最近 50 条） */
  getPosDiagErrors(): Array<{ file: string; line: number | null; text: string }>;
}

/** 定位链的累计诊断（与 legacy `_posDiag` 同口径，只记账不外抛） */
const posDiag: PosDiagState = {
  total: 0,
  mismatch: 0,
  mcNull: 0,
  mcNoBlocks: 0,
  mcMiss: 0,
  textFallback: 0,
  fail: 0,
};

/** 定位失败的明细上限：同一篇坏文档能刷出成百条，诊断面板只要「最近的一批」 */
const POS_DIAG_ERROR_LIMIT = 50;
const posDiagErrors: Array<{ file: string; line: number | null; text: string }> = [];

export function createRenderHostMembers(deps: RenderHostDeps): RenderHostMembers {
  const pushPosDiagError = (file: string, line: number | null, text: string): void => {
    posDiag.fail += 1;
    posDiagErrors.push({ file, line, text });
    if (posDiagErrors.length > POS_DIAG_ERROR_LIMIT) posDiagErrors.shift();
    recordDiagnostic(
      "warn",
      `[locator] 取不到块 id：${file}${line === null ? "" : ` L${line}`} ${text.slice(0, 80)}`,
    );
  };

  const locatorDiag: LocatorDiag = { posDiag, pushError: pushPosDiagError };

  /** legacy `ensureCalloutMeta`：底部「创建于 … · N 字 · 🔗 被引用」小条，幂等 */
  const ensureCalloutMeta = (callout: HTMLElement, blockId: string): void => {
    if (!callout || !blockId) return;
    if (callout.querySelector(".hl-callout-meta")) return;
    if (!document.getElementById("hb-callout-meta-style")) {
      const style = document.createElement("style");
      style.id = "hb-callout-meta-style";
      style.textContent = [
        ".hl-callout-meta {",
        "  display: flex;",
        "  justify-content: flex-start;",
        "  gap: 10px;",
        "  margin-top: 6px;",
        "  padding: 4px 2px 0;",
        "  font-size: 12.5px;",
        "  line-height: 1.4;",
        "  color: var(--text-faint);",
        "  border-top: 1px dashed var(--background-modifier-border);",
        "  pointer-events: none;",
        "  user-select: none;",
        "}",
        '.hl-callout-meta .hl-meta-time::before { content: "\u{1F5D2} "; }',
        ".hl-callout-meta .hl-meta-count { margin-left: auto; }",
        '.hl-callout-meta .hl-meta-count::before { content: "\u270E "; }',
        ".hl-callout-meta .hl-meta-ref { pointer-events: auto; cursor: pointer; color: var(--text-accent); }",
        ".hl-callout-meta .hl-meta-ref:hover { text-decoration: underline; }",
        '.hl-callout-meta .hl-meta-ref::before { content: "\u{1F517} "; }',
      ].join("\n");
      document.head.appendChild(style);
    }

    // 创建时间：优先从块 id 时间戳反推（O(1)，不依赖内存索引与行号）
    let createdAt = 0;
    const domAnchor = (callout.textContent || "").slice(-300).match(/(?:^|[>\s])\^hl-([a-z0-9-]+)/);
    for (const id of [blockId, domAnchor ? `hl-${domAnchor[1]}` : ""]) {
      if (!id || !id.startsWith("hl-")) continue;
      const ts = parseInt(id.split("-")[1] ?? "", 10);
      if (!isNaN(ts) && ts > 1_000_000_000) {
        createdAt = ts * 1000;
        break;
      }
    }
    if (!createdAt) {
      const memBlock = deps.getBlocks().find((b) => b.id === blockId);
      if (memBlock?.createdAt) createdAt = memBlock.createdAt;
    }
    const timeStr = createdAt
      ? new Date(createdAt).toLocaleString("zh-CN", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";

    const rawText =
      (callout.querySelector(".callout-content") as HTMLElement | null)?.textContent ||
      callout.textContent ||
      "";
    const wordCount = countCalloutWords(rawText);

    const metaEl = document.createElement("div");
    metaEl.className = "hl-callout-meta";
    metaEl.setAttribute("contenteditable", "false");
    if (timeStr) {
      const timeSpan = (metaEl as HTMLElement & { createSpan(o: { cls: string }): HTMLElement })
        .createSpan({ cls: "hl-meta-time" });
      timeSpan.textContent = "创建于 " + timeStr;
    }
    const countSpan = (metaEl as HTMLElement & { createSpan(o: { cls: string }): HTMLElement })
      .createSpan({ cls: "hl-meta-count" });
    countSpan.textContent = `${wordCount} 字`;
    callout.appendChild(metaEl);

    metaEl.dataset.blockId = blockId;
    updateRefBadge(metaEl, blockId);
  };

  /** legacy `updateRefBadge`：按最新 referenceCount 增量更新「被引用 N」角标 */
  const updateRefBadge = (metaEl: HTMLElement, blockId: string): void => {
    const refCount = deps.getBlocks().find((b) => b.id === blockId)?.referenceCount || 0;
    let refEl = metaEl.querySelector(".hl-meta-ref") as HTMLElement | null;
    if (refCount > 0) {
      if (!refEl) {
        refEl = document.createElement("span");
        refEl.className = "hl-meta-ref";
        refEl.addEventListener("click", (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          void members.openReferenceViewForBlock(blockId);
        });
        metaEl.appendChild(refEl);
      }
      refEl.textContent = String(refCount);
    } else if (refEl) {
      refEl.remove();
    }
  };

  /** legacy `createFallbackBlockFromCallout`：内存未命中时按 DOM 造一个**不入索引**的块 */
  const createFallbackBlockFromCallout = (
    calloutEl: HTMLElement,
    blockId: string,
  ): HighlightBlock => {
    const contentEl = calloutEl.querySelector(".callout-content") as HTMLElement | null;
    let content = contentEl?.textContent || "";
    const metaKeys = [
      "[id::", "[title::", "[created::", "[note::", "[theme::", "[modified::",
      "[copied::", "[favorite::", "[references::", "[tags::", "[lastCopied::",
    ];
    for (const key of metaKeys) {
      let idx = content.indexOf(key);
      while (idx >= 0) {
        const end = content.indexOf("]", idx);
        if (end > idx) content = content.slice(0, idx) + content.slice(end + 1);
        idx = content.indexOf(key, idx + 1);
      }
    }
    content = content.replace(/\^hl-[a-zA-Z0-9-]+/g, "").trim();

    const tags = Array.from(
      new Set(
        (content.match(/#([^\s#]+)/g) || [])
          .map((t) => t.slice(1).trim())
          .filter(Boolean),
      ),
    );

    const calloutType = calloutEl.getAttribute("data-callout") || "highlight";
    const theme = calloutType.replace("highlight-", "");

    const app = deps.app as unknown as App;
    const ownerFile = resolveFileFromCalloutEl(app, calloutEl) ?? deps.app.workspace.getActiveFile();
    const filePath = ownerFile ? ownerFile.path : "";
    const fileName = ownerFile ? ownerFile.name : "";

    const now = Date.now();
    let createdAt = now;
    if (blockId.startsWith("hl-")) {
      const ts = parseInt(blockId.split("-")[1] || "0", 10);
      if (!isNaN(ts) && ts > 1_000_000_000) createdAt = ts * 1000;
    }
    const fallback: HighlightBlock = {
      id: blockId,
      content,
      theme: theme || undefined,
      filePath,
      fileName,
      lineNumber: 0,
      tags,
      note: "",
      createdAt,
      updatedAt: now,
      lastAccessedAt: null,
      fileModifiedAt: now,
      lastModifiedAt: now,
      copiedCount: 0,
      lastCopiedAt: null,
      referenceCount: 0,
      references: [],
      isFavorite: false,
      isStar: false,
    };
    // 刻意不推进 deps.blocks：推进去就成「幽灵块」（legacy 653 行原注释）
    recordDiagnostic(
      "warn",
      "[HighlightBlocks] createFallbackBlockFromCallout: 内存未命中，已根据 DOM 构造 fallback block（未写入内存） id=" +
        blockId,
    );
    return fallback;
  };

  /** legacy `resolveBlockFromCalloutDom`：点击期从 DOM 实时反查（源文件=真相） */
  const resolveBlockFromCalloutDom = (calloutEl: HTMLElement): HighlightBlock | null => {
    try {
      const app = deps.app as unknown as App;
      const file = resolveFileFromCalloutEl(app, calloutEl) ?? deps.app.workspace.getActiveFile();
      if (!file) return null;
      const ed = getEditorForCallout(app, calloutEl) ?? getEditorForPath(app, file.path);
      let id: string | null = null;
      if (ed) {
        try {
          const cm = (ed as unknown as { cm?: any }).cm;
          if (cm && typeof cm.posAtDOM === "function" && cm.contentDOM && cm.contentDOM.contains(calloutEl)) {
            const start = cm.state.doc.lineAt(cm.posAtDOM(calloutEl, 0)).number;
            let end = start;
            try {
              end = cm.state.doc.lineAt(cm.posAtDOM(calloutEl, 1e9)).number;
            } catch (e) {
              console.warn("[host-render] posAtDOM 末端失败", e);
            }
            const lo = Math.max(0, Math.min(start, end) - 15);
            const hi = Math.min(Math.max(start, end) + 3, ed.lineCount() - 1);
            let bestLine = -1;
            let bestDist = 999;
            for (let i = lo; i <= hi; i++) {
              const m = ed.getLine(i).match(/^\s*>?\s*\^hl-([a-z0-9-]+)\W*$/);
              if (!m) continue;
              const dist = Math.abs(i - start);
              if (dist < bestDist) {
                bestDist = dist;
                bestLine = i;
              }
            }
            if (bestLine >= 0) {
              const m = ed.getLine(bestLine).match(/^\s*>?\s*\^hl-([a-z0-9-]+)\W*$/);
              if (m) id = "hl-" + m[1];
            }
          }
        } catch (e) {
          console.warn("[host-render] DOM 反查失败", e);
        }
      }
      if (!id) {
        const lines = (calloutEl.textContent || "").split("\n");
        for (let i = lines.length - 1; i >= 0; i--) {
          const m = lines[i]?.match(/^\s*>?\s*\^hl-([a-z0-9-]+)\s*$/);
          if (m) {
            id = "hl-" + m[1];
            break;
          }
        }
      }
      if (!id) {
        pushPosDiagError(file.path, null, (calloutEl.textContent || "").replace(/\s+/g, " ").slice(0, 80));
        return null;
      }
      calloutEl.dataset.blockId = id;
      return deps.getBlocks().find((x) => x.id === id) ?? createFallbackBlockFromCallout(calloutEl, id);
    } catch (e) {
      console.warn("[host-render] resolveBlockFromCalloutDom 忽略异常", e);
      return null;
    }
  };

  /** legacy `unwrapCallout`：拆掉 callout 语法、保留正文（与 deleteBlock 的"移入回收站"不同） */
  const unwrapCallout = async (blockId: string, calloutEl?: HTMLElement): Promise<void> => {
    const normalizedId = blockId.replace(/^\^/, "");
    const block = deps.getBlocks().find((b) => b.id === normalizedId || b.id === blockId);
    try {
      const app = deps.app as unknown as App;
      let file = block
        ? (deps.app.vault.getAbstractFileByPath(block.filePath) as TFile | null)
        : null;
      if (!file && calloutEl) file = resolveFileFromCalloutEl(app, calloutEl);
      if (!file) {
        const alt = await findBlockFileAnywhere(app, normalizedId);
        if (alt) file = alt.file;
      }
      if (!file) {
        new Notice("找不到源文件（该高亮块可能已被移动或删除）");
        return;
      }

      let content = await deps.app.vault.read(file);
      let lines = content.split("\n");
      let { calloutStart, calloutEnd } = findCalloutRangeInFile(lines, normalizedId);

      if (calloutStart === -1 && calloutEl) {
        const realFile = resolveFileFromCalloutEl(app, calloutEl);
        if (realFile && realFile.path !== file.path) {
          const realContent = await deps.app.vault.read(realFile);
          const realRange = findCalloutRangeInFile(realContent.split("\n"), normalizedId);
          if (realRange.calloutStart !== -1) {
            file = realFile;
            content = realContent;
            lines = realContent.split("\n");
            calloutStart = realRange.calloutStart;
            calloutEnd = realRange.calloutEnd;
          }
        }
      }

      if (calloutStart === -1) {
        new Notice("找不到 callout 起始位置：锚点 ^" + normalizedId + " 在源文件中未找到（若来自嵌入块，请到原文件操作）");
        return;
      }
      if (calloutEnd === -1) {
        new Notice("找不到 callout 结束位置（该块可能仅在视图中存在）");
        return;
      }

      const newLines: string[] = [];
      for (let i = calloutStart + 1; i < calloutEnd; i++) {
        let line = lines[i];
        if (line === undefined) continue;
        const trimmed = line.trim();
        if (trimmed.startsWith("^hl-") || trimmed.startsWith("[id::")) continue;
        if (trimmed === "") {
          newLines.push("");
          continue;
        }
        if (trimmed.startsWith(">")) line = trimmed.substring(1).trimStart();
        newLines.push(line);
      }
      const newContent = [
        ...lines.slice(0, calloutStart),
        ...newLines,
        ...lines.slice(calloutEnd + 1),
      ].join("\n");

      // 定位与写回之间用户可能已编辑：重读比对后再写（legacy 02-3 同款）
      const target = file;
      let skipped = false;
      await withFileWriteLock(target.path, async () => {
        const current = await deps.app.vault.read(target);
        if (current !== content) {
          skipped = true;
          return;
        }
        await deps.app.vault.modify(target, newContent);
      });
      if (skipped) {
        new Notice("文件在删除期间被修改，已跳过。请确认内容后重试");
        return;
      }
      new Notice("高亮块已删除，正文内容已保留");
      window.setTimeout(() => void deps.reloadBlocks(), 500);
    } catch (e) {
      recordDiagnostic("error", "[unwrapCallout] 失败: " + String(e));
      new Notice("删除高亮块失败，请检查控制台");
    }
  };

  /**
   * legacy `recalibrateRenderedCallouts`：源文件=真相。
   * 逐 callout 用 posAtDOM 取源行再向下扫首个严格 `^hl-` 锚点（排除正文 `[[#^...]]` 引用污染），
   * 与 DOM 上 `dataset.blockId` 比对，不一致就改 id + 刷元数据小条。
   */
  const recalibrateRenderedCallouts = async (targetPath?: string): Promise<number> => {
    const app = deps.app as unknown as App;
    const callouts = Array.from(
      document.querySelectorAll('.callout[data-callout^="highlight-"]'),
    ) as HTMLElement[];
    const target = targetPath ? normalizePath(targetPath) : null;
    let fixed = 0;
    for (const callout of callouts) {
      const file = resolveFileFromCalloutEl(app, callout) ?? deps.app.workspace.getActiveFile();
      if (!file) continue;
      if (target && normalizePath(file.path) !== target) continue;
      const realId = locResolveCalloutBlockId(app, callout, undefined, locatorDiag).id;
      if (!realId) continue;
      if (callout.dataset.blockId !== realId) {
        callout.dataset.blockId = realId;
        fixed += 1;
      }
      const meta = callout.querySelector('.hl-callout-meta') as HTMLElement | null;
      if (meta) {
        meta.dataset.blockId = realId;
        updateRefBadge(meta, realId);
      }
      ensureCalloutMeta(callout, realId);
    }
    return fixed;
  };

  const members: RenderHostMembers = {
    registerMarkdownPostProcessor: (cb) => {
      const port = deps.getEditorPort();
      if (!port) {
        deps.log("02 渲染管线未挂：KnowledgeEditorPort 未注入（单测/冒烟环境属预期）");
        return;
      }
      port.registerMarkdownPostProcessor(cb);
    },
    registerEvent: (ref) => {
      const port = deps.getEditorPort();
      if (port && ref) port.registerEvent(ref);
    },
    resolveCalloutBlockId: (callout, context) =>
      locResolveCalloutBlockId(deps.app as unknown as App, callout, context, locatorDiag),
    resolveAnchorIdByReadingFile: (filePath, calloutLine, range = 80) =>
      resolveAnchorIdByReadingFile(deps.app as unknown as App, filePath, calloutLine, range),
    ensureCalloutMeta,
    updateRefBadge,
    resolveFileFromCalloutEl: (calloutEl) =>
      resolveFileFromCalloutEl(deps.app as unknown as App, calloutEl),
    resolveBlockFromCalloutDom,
    createFallbackBlockFromCallout,
    findCalloutRangeInFile,
    findBlockFileAnywhere: (blockId) =>
      findBlockFileAnywhere(deps.app as unknown as App, blockId),
    unwrapCallout,
    /**
     * legacy `locateBlockToView` 会等视图 3s 就绪再调 focusBlock（三层兜底：一致性检查、
     * React ref 未挂不算失败、focusBlock 的 Promise 拒绝单独兜）。合一后视图仍是同一批
     * 搬迁件、`focusBlock` 语义没变，但「取 leaf → 等就绪」这套要 workspace.getLeavesOfType，
     * 本批先收敛为「打开视图」——**能到位但不会滚动高亮**，属如实降级。
     */
    locateBlockToView: async (blockId, target) => {
      const viewId = target === "sidebar" ? "highlight-blocks-sidebar-view" : "flomo-view";
      deps.openView(viewId);
      recordDiagnostic(
        "warn",
        `[locateBlockToView] 已打开 ${target} 视图，滚动定位待接 getLeavesOfType（block=${blockId}）`,
      );
      return true;
    },
    /**
     * legacy 版本会设 `pendingReferenceFocus = {blockId, nonce}` 再激活引用视图，
     * 视图侧读它做定位。合一里 pendingReferenceFocus 属于宿主字段、视图仍在读，
     * 但本批没把它搬上 host（引用视图侧未核），故只打开视图并提示。
     */
    openReferenceViewForBlock: async (blockId) => {
      if (!deps.getBlocks().some((b) => b.id === blockId)) {
        new Notice("引用视图里暂时没有这个块：可能刚建、还没被扫描到，稍后刷新视图再试", 5000);
      }
      deps.openView("reference-manager-view");
      recordDiagnostic(
        "warn",
        `[locate] 已打开引用视图，pendingReferenceFocus 未接（block=${blockId}）`,
      );
    },
    showEditModal: (block) => {
      // EditBlockModal 属 A3 模态批；此处按 host.editBlock 的既有降级（定位到笔记）
      new Notice("编辑模态未接，已定位到块所在笔记，可直接编辑 callout");
      void deps.editBlock(block.id);
    },
    /**
     * legacy `ModalControllers.showThemeTemplateModal`：M3-73 起搬了真的
     * `ThemeTemplatePickerModal`（含 ThemeCombobox / ErrorBoundary），这里按原文重放：
     * 当前块主题不在主题表里时补一条占位，避免选择器显示空白。
     */
    showThemeTemplateModal: (block) => {
      const deps4 = deps;
      if (
        !deps4.createTheme ||
        !deps4.updateThemeColor ||
        !deps4.updateThemeSkin ||
        !deps4.retitleCalloutTheme
      ) {
        new Notice("主题模板选择器未接线（缺 host 主题写面）");
        return;
      }
      const themes = (deps.getSettings().themes || []).slice() as Array<{
        name: string;
        color?: string;
      }>;
      if (block.theme && !themes.some((t) => t.name === block.theme)) {
        themes.push({ name: block.theme, color: "#8b5cf6" });
      }
      void import("./ports/02/components/ThemeTemplatePickerModal.tsx")
        .then((m) => {
          const modal = new m.ThemeTemplatePickerModal(deps.app as unknown as App, {
            app: deps.app as unknown as App,
            currentTheme: block.theme,
            themes: themes as never,
            onCreateTheme: (n, c, t) => deps4.createTheme!(n, c, t),
            onUpdateThemeColor: (n, c) => {
              void deps4
                .updateThemeColor!(n, c)
                .then(() => deps4.refreshViews?.())
                .catch(() => undefined);
            },
            onUpdateThemeTemplate: (n, t) => {
              void deps4
                .updateThemeSkin!(n, "doc", t)
                .then(() => deps4.refreshViews?.())
                .catch(() => undefined);
            },
            onApplyTheme: (name) => {
              void deps4.retitleCalloutTheme!(block.id, name);
            },
          });
          modal.open();
        })
        .catch((e) => {
          deps.log(`主题模板选择器打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("主题模板选择器打开失败，详见控制台");
        });
    },
    setSafeTimeout: (fn, ms) => window.setTimeout(fn, ms),
    scanBlocks: () => deps.reloadBlocks(),
    pushPosDiagError,
    recalibrateRenderedCallouts,
    getPosDiagSnapshot: () => ({ ...posDiag }),
    getPosDiagErrors: () => posDiagErrors.slice(),
  };

  return members;
}
