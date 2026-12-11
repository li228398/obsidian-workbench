/**
 * 悬浮大纲「回到顶部 / 回到底部」的滚动逻辑，抽成无重依赖的纯函数，
 * 便于离线集成测试（大纲仓库的 `npm run sim` 用合成 view mock 三种模式）。
 *
 * 为什么抽出来：原实现是 FloatingTocView 的 private 方法，import 整个类会拉入
 * flash-highlight / outline-health / heading-time-tag 等 DOM 相关模块，Node 仿真跑不起来。
 * 这里只依赖传入的 `view` 结构（getMode / editor / contentEl），不引入任何插件模块。
 */
export interface ScrollableView {
  getMode?: () => string | undefined;
  editor?: {
    scrollIntoView: (range: { from: { line: number; ch: number }; to: { line: number; ch: number } }, center?: boolean) => void;
    lineCount: () => number;
  };
  contentEl: { querySelector: (sel: string) => HTMLElement | null };
}

/**
 * 按当前视图模式分流滚动：
 * - `preview`（阅读模式）：用 `.markdown-preview-view` 的 `scrollHeight - clientHeight` 像素滚动
 *   （渲染高度 ≠ 行数，行号滚动会跳错）；setTimeout 等 DOM 布局稳定。
 * - `source` / `live`（源码 / 实时预览）：只用编辑器 `scrollIntoView` 滚末行。
 *
 * ⚠️ Live Preview 下 `.markdown-preview-view` 容器虽仍在 DOM，但高度异常
 * （scrollHeight≈clientHeight），若「bottom」走 preview 路径会把算出的 top=0 当成目标，
 * 把刚滚到底的内容拉回顶部 → 表现为「回到底部却跳到顶」。故严格按 getMode 分流，
 * 非 preview 模式绝不碰 preview 容器。
 */
export function scrollToEdge(view: ScrollableView, edge: "top" | "bottom"): void {
  const mode = view.getMode?.();
  const isPreview = mode === "preview";
  if (edge === "top") {
    view.editor?.scrollIntoView({ from: { line: 0, ch: 0 }, to: { line: 0, ch: 0 } }, true);
    if (isPreview) {
      const pv = view.contentEl.querySelector(".markdown-preview-view");
      if (pv) pv.scrollTop = 0;
    }
    return;
  }
  if (isPreview) {
    const pv = view.contentEl.querySelector(".markdown-preview-view");
    if (pv) {
      setTimeout(() => {
        pv.scrollTop = Math.max(0, pv.scrollHeight - pv.clientHeight);
      }, 50);
      return;
    }
  }
  // 源码 / 实时预览：直接滚到末行（编辑器没有可读的 preview 高度，走这里不会被误拉回顶部）
  const last = Math.max(0, (view.editor?.lineCount() ?? 1) - 1);
  view.editor?.scrollIntoView({ from: { line: last, ch: 0 }, to: { line: last, ch: 0 } }, true);
}
