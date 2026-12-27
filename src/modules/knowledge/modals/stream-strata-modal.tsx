import { copyToClipboard } from "../../../core/ui/clipboard.ts";
import { applyModalLanguage } from "../../../core/ui/modal-language";
// 溪流与地层模态的挂载控制器（M3-71）。
//
// legacy 壳在 `ModalControllers.tsx` 的 `showStreamStrataModal()`（76 行）。同 M3-62/68/69/70
// 只裁这一支 —— 那个 689 行文件把 9 个模态钉在一起。
//
// 两件组件都是**字节复制**（`StreamStrataModal.tsx` 512 行 SHA `B0B8CCBF209B`、
// `RandomRoamModal.tsx` 324 行 SHA `EFE676A596B2`），一行未改：
//   - `RandomRoamModal` 纯受控（app + blocks + 12 个回调），且只被 StreamStrata 内部调用，
//     所以它的 props 由组件自己传，壳完全不用管；
//   - `StreamStrataModal` 碰 plugin 的成员只有 3 个：`blocks`（缓存没加载完时轮询）、
//     `settings.streamHistoryLimit`、`showTimeArchiveModal()`。前两个 host 现成，
//     第三个在壳里落成「打开时光档案视图」（合计后的真入口，不是假按钮）。
//
// 一处如实记的降级：`onCopy` 在 legacy 里除了写剪贴板还会 `updateBlockMeta({copiedCount})`。
// 合一没把 cacheManager 暴露给模态，所以这里只做复制 + 提示，「复制次数」统计不进账。
import * as ReactDOM from "react-dom/client";
import React from "react";
import { Modal, Notice, Platform } from "obsidian";
import { ErrorBoundary } from "../ports/02/components/ErrorBoundary.tsx";
import { StreamStrataModal } from "../ports/02/components/StreamStrataModal.tsx";
import type { HighlightBlock, PluginSettings } from "../ports/02/types.ts";

/** `StreamStrataModal` 实际会碰的 3 个 plugin 成员（键名必须同名，改名等于静默失灵）。 */
export interface StreamStrataPluginFacade {
  blocks: HighlightBlock[];
  settings: Record<string, unknown>;
  showTimeArchiveModal?: () => void;
}

export interface StreamStrataHostDeps {
  app: unknown;
  blocks: HighlightBlock[];
  settings: PluginSettings;
  saveSettings?: () => unknown;
  refreshViews?: () => Promise<void> | void;
  openFileAtLine?: (filePath: string, lineNumber?: number, blockId?: string) => unknown;
  toggleFavorite?: (blockId: string) => Promise<void>;
  togglePlanToCite?: (blockId: string) => Promise<void>;
  handleRate?: (blockId: string, rating: number) => Promise<void>;
  saveBlockContent?: (blockId: string, content: string) => Promise<void>;
  editBlock?: (blockId: string) => Promise<void>;
  openFlomoAndFocus?: (blockId: string) => void;
  openTimeArchive?: () => void;
}

let openShell: Modal | null = null;

export function openStreamStrataModal(host: StreamStrataHostDeps): void {
  try {
    openShell?.close();
  } catch {
    /* 已关掉的实例再关会抛，忽略 */
  }
  openShell = null;

  const settings = host.settings as unknown as Record<string, unknown>;
  // 缓存可能仍在加载：不因 blocks 为空提前返回，交给组件内部轮询 plugin.blocks。
  // 所以 `blocks` 传的是**引用**（每次读 facade.blocks 拿到的都是 host 当前数组）。
  const streamCount = Math.max(1, Math.min(50, (host.settings?.streamCount as number) ?? 10));

  const facade: StreamStrataPluginFacade = {
    get blocks() {
      return host.blocks;
    },
    settings,
    showTimeArchiveModal: () => host.openTimeArchive?.(),
  } as StreamStrataPluginFacade;

  let shell: Modal | null = null;
  shell = new (class extends Modal {
    private root: ReactDOM.Root | null = null;
    onOpen(): void {
      applyModalLanguage(this);
      const { contentEl, modalEl } = this;
      contentEl.style.padding = "0";
      contentEl.style.overflow = "auto";
      // 移动端近全屏 + 内容区内部滚动（legacy HZ-38：不加这个类，高度被钳住、底部说明被裁断）
      modalEl.addClass("hb-modal-mobile-full");
      // 2026-12-27：口径统一为可滚动模态壳（桌面宽度 760、高度 ≤86vh），避免选择页卡片被 flex 压扁
      modalEl.addClass("hb-ss-modal-shell");
      this.root = ReactDOM.createRoot(contentEl);
      this.root.render(
        <ErrorBoundary fallback="溪流与地层面板加载出错">
          <StreamStrataModal
            app={host.app as never}
            plugin={facade as never}
            blocks={host.blocks}
            tagColors={(host.settings?.tagColors as Record<string, string>) || {}}
            themes={(host.settings?.themes as never) || []}
            isMobile={Platform.isMobile}
            showRelativeTime={(host.settings?.showRelativeTime as boolean) ?? true}
            streamCount={streamCount}
            onCopy={(b: HighlightBlock) => {
              void copyToClipboard(b.content).then(
                () => new Notice("已复制高亮块内容"),
                () => new Notice("复制失败"),
              );
            }}
            onNavigate={(filePath: string, lineNumber?: number, blockId?: string) => {
              host.openFileAtLine?.(filePath, lineNumber, blockId);
              shell?.close();
            }}
            onToggleFavorite={(id: string) => {
              void host.toggleFavorite?.(id);
            }}
            onTogglePlanToCite={(id: string) => {
              void host.togglePlanToCite?.(id);
            }}
            onRate={(id: string, rating: number) => {
              void host.handleRate?.(id, rating);
            }}
            onSaveContent={(id: string, content: string) => {
              void host.saveBlockContent?.(id, content);
            }}
            onEdit={(block: HighlightBlock) => {
              // 合一的结构化编辑框未搬，host.editBlock 降级为「定位到笔记」（同 M3-70 收件箱）
              void host.editBlock?.(block.id);
            }}
            onOpenInFlomo={(id: string) => {
              shell?.close();
              host.openFlomoAndFocus?.(id);
            }}
            onStreamCountChange={(next: number) => {
              const clamped = Math.max(1, Math.min(50, Math.round(next)));
              host.settings.streamCount = clamped;
              const proxy = host as unknown as { saveProjectedSetting?: (key: string, value: unknown) => Promise<void> };
              void proxy.saveProjectedSetting?.("stream-count", clamped);
              void host.saveSettings?.();
            }}
            onClose={() => shell?.close()}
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
