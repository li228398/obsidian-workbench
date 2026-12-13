// 跨段落「标记起点 → 完成选择」创建高亮块（M3-67 接回，legacy `src/multiSelect.ts`）
//
// 痛点与算法照 legacy 不变：移动端手指滑动跨段落选文本极难（选择柄乱跳），改用「打点」两步引导：
//   1) 标记起点：记录光标 anchor + 当前文件，在编辑器内渲染可见的「📍起点」标记
//   2) 光标移到目标末端（点击/拖动选择柄，滚动不改光标）
//   3) 完成选择：组合 anchor 与终点 cursor 成选区，复用 AddBlockModal 读 getSelection() 建跨段落 callout
//
// 状态存模块级（legacy 铁律：不动 main.tsx）。起点标记用 DOM 覆盖层 + EditorView.coordsAtPos()
// 定位，不依赖 Obsidian 不导出的 CM6 装饰 API —— 这三条都原样保留。
//
// 与 legacy 的四处差异（都是合一口径导致，不是取舍）：
//   1. `HighlightBlocksPlugin` 不存在了 → 换成 `MultiSelectHost` 窄接口，只要求 `app.workspace`。
//   2. `installMultiSelectAutoReset(plugin)` 里 `plugin.registerEvent` 是 Obsidian Plugin 的方法，
//      合一里没有插件实例 → 改为导出 `resetMultiSelectMark()`，由模块壳在 index.ts 注册
//      `workspace.on("active-leaf-change")` 并把它塞进 disposers（卸载时 offref）。
//   3. `new AddBlockModal(plugin, ...)` 的第一参改为宿主 host（AddBlockModal 要的
//      blocks/settings/主题读写方法都在 host 上，M3-36 起同款写法见 commands.ts 的新建块命令）。
//   4. `resetMark(plugin)` 的 plugin 参数在 legacy 里就没用到，本批去掉。
//
// 样式（`.hb-mark-start-overlay`）早在份内 styles.css 里，无需另搬。

import { MarkdownView, Notice, TFile, type Editor, type EditorPosition } from "obsidian";
// `AddBlockModal` 不静态 import：它是 .tsx（React 组件树），静态引会把整棵树拖进命令表与单测的
// 加载链（Node 的 transform-types 不处理 .tsx，单测直接 ERR_UNKNOWN_FILE_EXTENSION）。
// 它只在「完成选择」那一刻用一次 → 动态 import（M3-56 同款处理）。

/** 只要求用到的那一面：取活跃 Markdown 视图。AddBlockModal 的宿主由调用方整体传入。 */
export interface MultiSelectHost {
  app: {
    workspace: {
      getActiveViewOfType<T>(type: new (...args: never[]) => T): T | null;
    };
  };
}

let markStartPos: EditorPosition | null = null;
let markFile: TFile | null = null;
let markerEl: HTMLElement | null = null;

/** 取活跃视图的 CM6 EditorView（`editor.cm` 不在 Obsidian 公开类型里，legacy 同样 as any） */
function getCMView(host: MultiSelectHost): {
  state: { doc: { lines: number; line(n: number): { from: number; length: number } } };
  coordsAtPos(pos: number): { left: number; top: number } | null;
  scrollDOM: HTMLElement;
} | null {
  const view = host.app.workspace.getActiveViewOfType(MarkdownView);
  if (!view || !view.editor) return null;
  return (view.editor as unknown as { cm?: never }).cm ?? null;
}

/** 在编辑器内当前起点位置渲染「📍起点」覆盖标记（DOM 覆盖层，随滚动移动） */
function showStartMarker(host: MultiSelectHost): void {
  removeStartMarker();
  const cm = getCMView(host);
  if (!cm || !markStartPos) return;
  const maxLine = cm.state.doc.lines;
  const lineNo = Math.min(markStartPos.line + 1, maxLine);
  const line = cm.state.doc.line(lineNo);
  const pos = line.from + Math.min(markStartPos.ch, line.length);
  const coords = cm.coordsAtPos(pos);
  if (!coords) return;
  const scroller = cm.scrollDOM;
  const rect = scroller.getBoundingClientRect();
  const el = document.createElement("div");
  el.className = "hb-mark-start-overlay";
  el.textContent = "📍起点";
  // 位置只能内联：坐标是逐次算出来的，CSS 表达不了（不是"临时样式"，是动态几何）
  el.style.position = "absolute";
  el.style.left = `${coords.left - rect.left + scroller.scrollLeft}px`;
  el.style.top = `${coords.top - rect.top + scroller.scrollTop}px`;
  scroller.appendChild(el);
  markerEl = el;
}

/** 移除起点标记覆盖层 */
function removeStartMarker(): void {
  if (markerEl && markerEl.parentElement) {
    markerEl.parentElement.removeChild(markerEl);
  }
  markerEl = null;
}

/** 清空起点状态与覆盖层（切文件 / 创建完成 / 中途取消时调） */
export function resetMultiSelectMark(): void {
  markStartPos = null;
  markFile = null;
  removeStartMarker();
}

/** 当前是否已标记起点（供命令名/测试查状态） */
export function hasMultiSelectMark(): boolean {
  return markStartPos !== null && markFile !== null;
}

/** 步骤1：标记多段选择起点（若已有起点则视为「完成」——智能切换，legacy V1-D 合并行为） */
export function markSelectionStart(host: MultiSelectHost): void {
  if (markStartPos && markFile) {
    completeMultiSelect(host);
    return;
  }

  const view = host.app.workspace.getActiveViewOfType(MarkdownView);
  if (!view || !view.editor) {
    new Notice("请先打开一个 Markdown 文件");
    return;
  }
  const pos = view.editor.getCursor();
  markStartPos = pos;
  markFile = view.file;
  showStartMarker(host);
  new Notice(
    `📍 已标记起点（第 ${pos.line + 1} 行）。移动到终点后，再次点击「多段选择」即可。`,
  );
}

/** 步骤2：完成选择并创建（复用 AddBlockModal，跨段落 \n 天然支持） */
function completeMultiSelect(host: MultiSelectHost): void {
  const view = host.app.workspace.getActiveViewOfType(MarkdownView);
  if (!view || !view.editor || !markStartPos || !markFile) {
    resetMultiSelectMark();
    new Notice("起点未标记或已失效，请重新标记");
    return;
  }
  // 切文件则起点作废（脏锚点）
  if (view.file !== markFile) {
    resetMultiSelectMark();
    new Notice("已切换文件，起点失效，请重新标记");
    return;
  }

  let endPos = view.editor.getCursor();
  let startPos = markStartPos;
  // 起点与终点相同（没移动光标）→ 提示并保留标记，不误创建
  if (startPos.line === endPos.line && startPos.ch === endPos.ch) {
    new Notice("起点与终点相同：请先把光标移到目标段落末尾，再点「多段选择」");
    return;
  }
  // 确保 start 在前、end 在后
  if (startPos.line > endPos.line || (startPos.line === endPos.line && startPos.ch > endPos.ch)) {
    const tmp = startPos;
    startPos = endPos;
    endPos = tmp;
  }

  // 精准选中跨段落内容
  view.editor.setSelection(startPos, endPos);
  // 起点标记延到弹窗关闭时再清：点「取消」时还能重试（legacy 修过的同一个坑）
  const editor = view.editor as unknown as Editor;
  void import("./components/AddBlockModal.tsx")
    .then(({ AddBlockModal }) => {
      new AddBlockModal(host as never, editor, () => resetMultiSelectMark()).open();
    })
    .catch(() => {
      new Notice("创建高亮块弹窗加载失败，请改用「新建高亮块」命令");
      resetMultiSelectMark();
    });

  new Notice("📝 已选中跨段落内容，确认后创建（点「取消」可保留起点重试）");
}
