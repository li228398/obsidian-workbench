import { applyModalLanguage } from "../../../core/ui/modal-language";
// 战线（每日模态）的挂载控制器（M3-68）。
//
// legacy 的壳在 `ModalControllers.tsx` 的 `showFrontlineModal()`（约 35 行）：一个匿名
// `class extends Modal` + 在 `contentEl` 上 mount React root + `ErrorBoundary` 包组件。
// 那个文件 689 行、把 9 个模态钉在同一份 import 里（RandomRoam / DataMaintenance /
// TagManagement / StreamStrata / Topography / Lighthouse / Inbox / Frontline…），整件搬不进来
// —— 与 M3-62 裁「导出」一支同一个理由。这里只裁「战线」这一支，一个不多。
//
// 与 legacy 的三处差异（都是合一口径导致，不是取舍）：
//   1. `plugin` 只被面板里的 4 个软跳转按钮用到（`plugin?.xxx`，已有 typeof 守卫），
//      所以这里传一个「跳转表」对象即可，不需要旧插件实例。
//   2. `isMobile` 不传：组件声明了这个 prop 但**函数体内一次没用到**（实查 4 处引用里
//      2 处是类型声明、1 处是解构、1 处是解构默认值），传它只是把 legacy 的形状照抄一遍。
//   3. 组件与 service 都是**字节复制**（SHA 见 docs/88 延伸记录），路径相对关系恰好等价。
//
// 样式在 `frontline-modal.css`（`hb-frontline*` 类，从 legacy `src/styles.css:6576-6675` 整段搬）。
import * as ReactDOM from "react-dom/client";
import React from "react";
import { Modal } from "obsidian";
import { ErrorBoundary } from "../ports/02/components/ErrorBoundary.tsx";
import { FrontlineModal } from "../ports/02/components/frontline/FrontlineModal.tsx";

/**
 * 面板里四个软跳转按钮的落点。键名必须与 legacy `showFrontlineModal` 传进去的插件成员同名
 * （组件里写的是 `plugin?.activateFlomoView` 这类），换名字就等于静默失灵。
 */
export interface FrontlineQuickTargets {
  activateFlomoView?: () => void;
  showRandomRoamModal?: () => void;
  showInboxModal?: () => void;
  showTopographyModal?: () => void;
}

export interface FrontlineModalHost {
  /** Modal 构造要 app（`Modal(this.app)`） */
  app: unknown;
  blocks: readonly unknown[];
  /** 缺少某一项时那个按钮点了只关面板 —— 这是组件的既有行为（typeof 守卫），不做假按钮 */
  quickTargets: FrontlineQuickTargets;
}

let openShell: Modal | null = null;

export function openFrontlineModal(host: FrontlineModalHost): void {
  // 重复点命令不该出两个面板（legacy 靠每次都 new，关闭后自然回收；这里显式收一下，
  // 也防「同一个 Modal 被 open 两次」把 root 挂重）
  try {
    openShell?.close();
  } catch {
    /* 已关掉的实例再关一次会抛，忽略即可 */
  }
  openShell = null;

  const modal = new (class extends Modal {
    private root: ReactDOM.Root | null = null;
    constructor(app: unknown, private quick: FrontlineQuickTargets, private blocks: readonly unknown[]) {
      super(app as never);
    }
    onOpen(): void {
      applyModalLanguage(this);
      const { contentEl } = this;
      // legacy 同款：Modal 默认给内距，React 面板自己排版，所以清掉
      contentEl.style.padding = "0";
      contentEl.style.overflow = "auto";
      this.root = ReactDOM.createRoot(contentEl);
      this.root.render(
        <ErrorBoundary fallback="战线面板加载出错">
          <FrontlineModal
            app={this.app}
            plugin={this.quick}
            blocks={this.blocks as never}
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
  })(host.app, host.quickTargets, host.blocks);

  openShell = modal;
  modal.open();
}
