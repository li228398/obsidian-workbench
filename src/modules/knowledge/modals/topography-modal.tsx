import { applyModalLanguage } from "../../../core/ui/modal-language";
// 主题与标签总览（用户画像）的挂载控制器（M3-69）。
//
// legacy 的壳在 `ModalControllers.tsx` 的 `showTopographyModal()`（约 28 行）：匿名
// `class extends Modal` + `contentEl` 上 mount React root + `ErrorBoundary` 包组件。
// 与 M3-62 / M3-68 同一个理由只裁这一支 —— 那个 689 行的文件把 9 个模态钉在一起。
//
// 组件是**字节复制**（`ports/02/components/TopographyModal.tsx`，645 行，SHA `9F5C3327AF0A`），
// 一行未改。它要的 plugin 成员只有 5 个，全部在合一里能找到对应，所以这里造一个 5 键门面，
// **不新增任何业务方法**：
//   blocks       → host.blocks（真数组，引用）
//   settings     → host.settings（真对象，组件会直接写 `settings.topoPinned`，必须是引用）
//   saveSettings → host.saveSettings（M3-39 起就有：整份 PluginSettings 写 state 桶）
//   updateViews  → host.updateViews（M3-63：广播 highlight-changed 让视图重算）
//   closeModal   → 本壳的 `modal.close()`
//
// 最后一条是唯一「legacy 有、合一没有」的成员。不给的话右上角 ✕ 点了没反应 —— 那是假按钮。
// 所以关窗动作由壳自己提供，组件继续保持字节一致。
import * as ReactDOM from "react-dom/client";
import React from "react";
import { Modal } from "obsidian";
import { ErrorBoundary } from "../ports/02/components/ErrorBoundary.tsx";
import { TopographyModal } from "../ports/02/components/TopographyModal.tsx";

/** 组件实际会碰的 5 个成员（键名必须与组件里的 `plugin.xxx` 同名，改名等于静默失灵）。 */
export interface TopographyPluginFacade {
  blocks: readonly unknown[];
  settings: Record<string, unknown>;
  saveSettings?: () => unknown;
  updateViews?: () => unknown;
  closeModal?: () => void;
}

export interface TopographyModalHost {
  app: unknown;
  blocks: readonly unknown[];
  /** 传**真对象引用**：组件会 `settings.topoPinned = next` 再调 saveSettings */
  settings: Record<string, unknown>;
  saveSettings?: () => unknown;
  updateViews?: () => unknown;
}

let openShell: Modal | null = null;

export function openTopographyModal(host: TopographyModalHost): void {
  try {
    openShell?.close();
  } catch {
    /* 已关掉的实例再关一次会抛，忽略 */
  }
  openShell = null;

  // closeModal 用闭包指向实例（构造期 `this` 还拿不到），所以先声明后赋值
  let shell: Modal | null = null;
  const facade: TopographyPluginFacade = {
    blocks: host.blocks,
    settings: host.settings,
    saveSettings: host.saveSettings,
    updateViews: host.updateViews,
    closeModal: () => shell?.close(),
  };

  shell = new (class extends Modal {
    private root: ReactDOM.Root | null = null;
    onOpen(): void {
      applyModalLanguage(this);
      const { contentEl } = this;
      contentEl.style.padding = "0";
      contentEl.style.overflow = "auto";
      this.root = ReactDOM.createRoot(contentEl);
      this.root.render(
        <ErrorBoundary fallback="用户画像面板加载出错">
          <TopographyModal app={this.app} plugin={facade} onClose={() => this.close()} />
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
