// 统一确认弹窗（P1 起核心层第一个对话框）
// ------------------------------------------------------------------
// 为什么不复用 01 的 `ports/01/ui/confirm.ts`：那是搬迁件，ports 之间不许互相引用
// （core / main 直接 import ports 的 UI 会把「冻结镜像」变成装配依赖）。
// 也不走 window.confirm：Obsidian 移动端上它可能返回 undefined，`!result` 会把高危操作直接放行。
//
// 视觉只用 Obsidian 原生 Modal 结构 + 内建按钮类（mod-cta / mod-warning），不新增自定义样式：
// P3 统一头部外壳还没落地，此时先给业务命令一个能用的确认框，不提前造壳。

import { Modal, type App } from "obsidian";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** 破坏性操作：确认按钮用 mod-warning（原生橙色），不是自定义红 */
  danger?: boolean;
}

export function confirmModal(app: App, options: ConfirmOptions): Promise<boolean> {
  // 无 DOM 环境（单测 / 纯逻辑调用）不可能有人点确认 → 一律按取消，避免 Promise 永远 pending
  if (typeof document === "undefined") return Promise.resolve(false);

  return new Promise((resolve) => {
    let done = false;
    const modal = new Modal(app);
    modal.titleEl.setText(options.title);

    const body = modal.contentEl.createEl("div");
    body.createEl("p", { text: options.message, cls: "wb-confirm-message" });

    const foot = modal.contentEl.createEl("div", { cls: "wb-confirm-footer" });
    const cancel = foot.createEl("button", { text: options.cancelText ?? "取消" });
    cancel.addEventListener("click", () => {
      done = true;
      modal.close();
      resolve(false);
    });
    const ok = foot.createEl("button", {
      text: options.confirmText ?? "确认",
      cls: options.danger ? "mod-warning" : "mod-cta",
    });
    ok.addEventListener("click", () => {
      done = true;
      modal.close();
      resolve(true);
    });

    modal.onClose = () => {
      modal.contentEl.empty();
      if (!done) resolve(false); // ESC / 点遮罩关闭都算取消
    };
    modal.open();
  });
}
