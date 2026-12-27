import { applyModalLanguage } from "../../../core/ui/modal-language";
// 收件箱（Inbox）模态的挂载控制器（M3-70）。
//
// legacy 的壳在 `ModalControllers.tsx` 的 `showInboxModal()`（112 行）。那个文件 689 行钉着
// 9 个模态，只裁这一支，和 M3-62 / M3-68 / M3-69 同一理由。
//
// 组件侧是**字节复制**（`ports/02/components/inbox/` 四件 + `gamification/ProgressBar.tsx`），
// 一行未改 —— `InboxModal` 是纯受控组件：它自己不碰 plugin，10 个副作用全走 props 回调。
// 所以合一口径全部收在**这个文件**里：
//   blocks / themes / suggestedTags  → host 现算
//   onAssignTheme                    → host.retitleCalloutTheme + refreshViews
//   onAddTag                         → host.updateBlockInFile（保留标题/主题/笔记）
//   onJump                           → host.openFileAtLine
//   onEdit                           → host.editBlock（合一降级为「定位到笔记」，见 host.ts:118）
//   onCollectAll                     → host.collectInboxBlocks
//   onOpenThemeManagement            → 本壳另开一个主题管理模态（复用已搬的 ThemeManagementPanel）
//
// 最后一条是这批唯一「legacy 有、合一没有」的入口：legacy 走主类的
// `showThemeManagementPanel()`（全局面板）。合一里主题管理是 `ShellHeader` 的内部 state
// （`ports/02/components/ShellHeader.tsx:299`），从模态里够不到 —— 所以这里用同一个组件
// 再开一个独立 Modal，props 照 ShellHeader:300-313 传，host 侧的 7 个方法全在（M3-56）。
import * as ReactDOM from "react-dom/client";
import React from "react";
import { Modal, Platform } from "obsidian";
import { ErrorBoundary } from "../ports/02/components/ErrorBoundary.tsx";
import { InboxModal } from "../ports/02/components/inbox/InboxModal.tsx";
import type { ThemeOption } from "../ports/02/components/inbox/InboxBlockCard.tsx";
import { ThemeManagementPanel } from "../ports/02/components/ThemeManagementPanel.tsx";
import { getAvailableTagsForEditModal } from "../ports/02/core/TagGetters.ts";
import { INBOX_THEME } from "../ports/02/core/inboxService.ts";
import type { HighlightBlock, PluginSettings } from "../ports/02/types.ts";

/** 壳需要的宿主能力。全部对应 legacy `plugin.` 上的同名成员，缺一个就少一个按钮。 */
export interface InboxHostDeps {
  app: unknown;
  blocks: HighlightBlock[];
  settings: PluginSettings;
  saveSettings?: () => unknown;
  /** 刷新 = `blocks 换新引用` + 广播（legacy `refreshViews()` 的合一等价物） */
  refreshViews?: () => Promise<void> | void;
  /** 只改 callout 主题后缀；silent 时不弹 Notice、不重扫（调用方负责统一收尾） */
  retitleCalloutTheme?: (blockId: string, theme: string, silent?: boolean) => Promise<void>;
  updateBlockInFile?: (
    blockId: string, content: string, tags: string[],
    note?: string, theme?: string, title?: string, existingBlock?: HighlightBlock,
  ) => Promise<void>;
  openFileAtLine?: (filePath: string, lineNumber: number, blockId?: string) => unknown;
  editBlock?: (blockId: string) => Promise<void>;
  collectInboxBlocks?: () => Promise<void>;
  // ---- 主题管理子模态要的 7 个（M3-56 已接）----
  // createTheme / renameTheme 在 host 上返回 `Promise<{success,message}>`（ThemeController 的
  // 统一回执），组件侧正好要这个形状，所以这里按原样透传、不做 Promise→void 的抹平。
  createTheme?: (name: string, color: string, templateId?: number) => Promise<{ success: boolean; message: string }>;
  updateThemeColor?: (name: string, color: string) => Promise<{ success: boolean; message: string }>;
  updateThemeSkin?: (name: string, scope: "view" | "doc", skinId: number | null) => Promise<void>;
  updateGlobalSkin?: (scope: "view" | "doc", skinId: number | null) => Promise<void>;
  renameTheme?: (oldName: string, newName: string) => Promise<{ success: boolean; message: string }>;
  deleteTheme?: (name: string) => Promise<{ success: boolean; message: string }>;
}

let openShell: Modal | null = null;
let openThemeShell: Modal | null = null;

/** 主题管理：独立 Modal + 复用已搬组件。props 口径与 ShellHeader:300-313 一致。 */
function openThemeManagement(host: InboxHostDeps): void {
  try {
    openThemeShell?.close();
  } catch {
    /* 已关掉的实例再关会抛，忽略 */
  }
  const shell = new (class extends Modal {
    private root: ReactDOM.Root | null = null;
    onOpen(): void {
      applyModalLanguage(this);
      const { contentEl } = this;
      contentEl.style.padding = "0";
      contentEl.style.overflow = "auto";
      this.root = ReactDOM.createRoot(contentEl);
      this.root.render(
        <ErrorBoundary fallback="主题管理面板加载出错">
          <ThemeManagementPanel
            blocks={host.blocks || []}
            tagColors={(host.settings?.tagColors as Record<string, string>) || {}}
            themes={host.settings?.themes || []}
            cardStyle={(host.settings?.cardStyle as never) ?? null}
            isMobile={Platform.isMobile}
            onUpdateGlobalSkin={(scope: "view" | "doc", skinId: number | null) => host.updateGlobalSkin?.(scope, skinId)}
            onCreateTheme={(name: string, color: string, templateId?: number) =>
              host.createTheme?.(name, color, templateId) ?? Promise.resolve({ success: false, message: "" })}
            onUpdateThemeColor={(name: string, color: string) =>
              host.updateThemeColor?.(name, color) ?? Promise.resolve({ success: false, message: "" })}
            onUpdateThemeSkin={(name: string, scope: "view" | "doc", skinId: number | null) =>
              host.updateThemeSkin?.(name, scope, skinId) ?? Promise.resolve()}
            onRenameTheme={(oldName: string, newName: string) =>
              host.renameTheme?.(oldName, newName) ?? Promise.resolve({ success: false, message: "" })}
            onDeleteTheme={(name: string) =>
              host.deleteTheme?.(name) ?? Promise.resolve({ success: false, message: "" })}
            onClose={() => this.close()}
          />
        </ErrorBoundary>,
      );
    }
    onClose(): void {
      this.root?.unmount();
      this.root = null;
      this.contentEl.empty();
      if (openThemeShell === this) openThemeShell = null;
    }
  })(host.app as never);
  openThemeShell = shell;
  shell.open();
}

/** 设置页「打开主题管理」/ 收件箱共用入口：独立 Modal + 复用 ThemeManagementPanel。 */
export function openThemeManagementModal(host: InboxHostDeps): void {
  openThemeManagement(host);
}

export function openInboxModal(host: InboxHostDeps): void {
  try {
    openShell?.close();
  } catch {
    /* 同上 */
  }
  openShell = null;

  // 主题候选：排除「收件箱」自身（底部已有专门的归入按钮），保留其余可分配主题
  const themeOptions = (): ThemeOption[] =>
    ((host.settings?.themes || []) as { name?: string; color?: string }[])
      .filter((t) => t && typeof t.name === "string" && t.name.trim() && t.name !== INBOX_THEME)
      .map((t) => ({ name: t.name as string, color: t.color || "#8b5cf6" }));

  const suggestedTags = (): string[] => {
    try {
      const tags = getAvailableTagsForEditModal({ blocks: host.blocks, settings: host.settings, app: host.app }) || [];
      return Array.isArray(tags) ? tags.filter(Boolean).slice(0, 8) : [];
    } catch {
      return [];
    }
  };

  // 写回后必须换一个新数组引用：retitleCalloutTheme 只改内存对象属性，引用不变则 React
  // useMemo 不重算，卡片不会从收件箱列表里消失（legacy 原注释）。
  const refreshNow = async (): Promise<void> => {
    try {
      await host.refreshViews?.();
    } catch {
      /* 刷新失败不影响已完成的写入 */
    }
  };

  const shell = new (class extends Modal {
    private root: ReactDOM.Root | null = null;
    onOpen(): void {
      applyModalLanguage(this);
      const { contentEl } = this;
      contentEl.style.padding = "0";
      // legacy HB-22（2026-11-12）：滚动权交给 `.hb-inbox__scroll`，容器限高 + 禁自身滚动，
      // 否则卡片一长（≈460px）底部「← 上一张 / 下一张 →」被挤出视口。
      contentEl.style.overflow = "hidden";
      contentEl.style.height = Platform.isMobile ? "88vh" : "min(82vh, 880px)";
      contentEl.style.display = "flex";
      contentEl.style.flexDirection = "column";
      this.root = ReactDOM.createRoot(contentEl);
      this.root.render(
        <ErrorBoundary fallback="收件箱面板加载出错">
          <InboxModal
            blocks={host.blocks}
            themes={themeOptions()}
            suggestedTags={suggestedTags()}
            isMobile={Platform.isMobile}
            onAssignTheme={async (blockId: string, theme: string) => {
              if (!theme || !theme.trim()) return;
              // silent：卡片自带 ✅ 回执，不再逐块弹 Notice；刷新由 refreshNow 统一收尾
              await host.retitleCalloutTheme?.(blockId, theme, true);
              await refreshNow();
            }}
            onOpenThemeManagement={() => openThemeManagement(host)}
            onAddTag={async (blockId: string, tag: string) => {
              const clean = (tag || "").trim().replace(/^#/, "");
              if (!clean) return;
              const block = (host.blocks || []).find((b) => b.id === blockId);
              if (!block) return;
              const curTags = Array.isArray(block.tags) ? block.tags.slice() : [];
              const finalTags = Array.from(new Set([...curTags, clean]));
              const content = typeof block.content === "string" ? block.content : String(block.content ?? "");
              await host.updateBlockInFile?.(
                blockId, content, finalTags, block.note, block.theme, block.title, block,
              );
              await refreshNow();
            }}
            onJump={(block: HighlightBlock) => {
              this.close();
              host.openFileAtLine?.(block.filePath, block.lineNumber ?? 0, block.id);
            }}
            onEdit={(block: HighlightBlock) => {
              // legacy 是 `showEditModal(block)`；合一的结构化编辑框未搬，
              // host.editBlock 降级为「定位到块所在笔记」，不崩但不开编辑弹窗（记缺口）
              void host.editBlock?.(block.id);
            }}
            onCollectAll={async () => {
              await host.collectInboxBlocks?.();
              await refreshNow();
            }}
            onClose={() => this.close()}
          />
        </ErrorBoundary>,
      );
    }
    onClose(): void {
      this.root?.unmount();
      this.root = null;
      this.contentEl.empty();
      if (openShell === this) openShell = null;
    }
  })(host.app as never);

  openShell = shell;
  shell.open();
}
