// 02 导出面板的挂载控制器（M3-62）。
//
// legacy 的 showExportModal 住在 `ModalControllers.tsx`（689 行），那个文件把 9 个模态钉在
// 同一份 import 里（RandomRoam / DataMaintenance / TagManagement / StreamStrata / Topography /
// Lighthouse / Inbox / Frontline…），整文件搬不进来。这里只裁出「导出」这一支：
// 建 body 容器 + 挂 React root，其余一个不多。
//
// 三个入口共用这一个面板：命令面板 `highlight-blocks-export`、功能中枢「导出高亮块」卡片、
// 浏览视图的导出按钮（后两者是已搬组件里的 `p.showExportModal?.()` 软调用）。
import * as ReactDOM from "react-dom/client";
import React from "react";
import { Notice } from "obsidian";
import { ExportModal } from "./ports/02/components/ExportModal.tsx";
import { ErrorBoundary } from "./ports/02/components/ErrorBoundary.tsx";
import { isMobile } from "./ports/02/views/index.tsx";

const CONTAINER_ID = "hb-export-modal-container";

let root: ReactDOM.Root | null = null;

/** 关掉并清干净（重复点命令不该出两个面板；插件卸载也要清，否则 root 挂在 body 上不走） */
export function closeKnowledgeExportModal(): void {
  try {
    root?.unmount();
  } catch {
    // 卸载异常不影响"把容器摘掉"这件事
  }
  root = null;
  document.getElementById(CONTAINER_ID)?.remove();
}

/**
 * 打开导出面板。返回 false 表示没打开（没有高亮块），调用方据此决定是否再提示。
 * 空库与"面板坏了"是两回事：前者照 legacy 弹提示，后者交给 ErrorBoundary 兜。
 */
export function showKnowledgeExportModal(blocks: readonly unknown[]): boolean {
  const target = Array.isArray(blocks) ? [...blocks] : [];
  if (!target.length) {
    new Notice("还没有高亮块，快去创建一些吧！");
    return false;
  }
  closeKnowledgeExportModal();

  const container = document.createElement("div");
  container.id = CONTAINER_ID;
  document.body.appendChild(container);
  root = ReactDOM.createRoot(container);

  root.render(
    <ErrorBoundary fallback="导出面板加载出错">
      <ExportModal blocks={target as never} onClose={closeKnowledgeExportModal} isMobile={isMobile()} />
    </ErrorBoundary>,
  );
  return true;
}
