// 测试专用 `@codemirror/state` / `@codemirror/view` 替身（**只在显式开启时**用）。
//
// 为什么需要：搬迁件里有 `import { DecorationSet } from "@codemirror/view"` 这种写法 ——
// `DecorationSet` 在 CM6 里只是**类型**，真包 ESM 并没有同名导出。tsc 不报（类型位），
// esbuild 打包时把它当未使用的 import 掉了，所以生产构建一直正常；但 node 的 ESM
// **实例化阶段**就会查这个名字，查到没有就 `SyntaxError: does not provide an export named`。
// 结果：任何直接 import 编辑器侧模块的 node 单测都加载不起来（M3-86 首次踩到）。
//
// 这里只提供"能加载 + 顶层语句不炸"的最小面：StateEffect / StateField / Decoration 等
// 都做成记账用的空壳，**不模拟 CM6 行为**。真行为由 smoke（jsdom + 真 bundle）承担，
// 单测只验装配与数据面，分工不重叠。
//
// 用法：`installTestHooks({ stubCodemirror: true })`，不开启则完全走真包（老测试不受影响）。

export const StateEffect = {
  define: () => ({ of: (v) => ({ value: v }), is: () => true }),
};

export const StateField = {
  define: (spec) => ({ spec }),
};

export const RangeSet = {
  empty: { size: 0, update: () => RangeSet.empty },
};

export const Decoration = {
  none: { isDecorationSet: true, size: 0 },
  mark: () => ({ spec: "mark" }),
  line: () => ({ spec: "line" }),
  widget: () => ({ spec: "widget" }),
  replace: () => ({ spec: "replace" }),
  set: () => ({ isDecorationSet: true, size: 0 }),
};

/** 真包里不存在这个名字（只是类型），这里补一个值导出，只为让 import 不炸 */
export const DecorationSet = {
  none: { isDecorationSet: true, size: 0 },
  empty: { isDecorationSet: true, size: 0 },
};

/** facet 空壳：`of` / `compute` / `combine` 三个方法够顶层装配用（不模拟合并语义） */
const facet = () => ({
  of: () => ({ facet: true }),
  compute: () => ({ facet: true }),
  combine: () => ({ facet: true }),
});

export class EditorView {}
EditorView.decorations = facet();
EditorView.updateListener = facet();
EditorView.domEventHandlers = () => ({ facet: true });
EditorView.theme = () => ({});
EditorView.baseTheme = () => ({});
EditorView.editorAttributes = facet();
EditorView.contentAttributes = facet();
export class BlockInfo {}

export class GutterMarker {
  elementClass = "";
  toDOM() {
    return null;
  }
  eq() {
    return false;
  }
}

export class WidgetType {
  toDOM() {
    return null;
  }
  eq() {
    return false;
  }
  ignoreEvent() {
    return true;
  }
}

export const gutter = (spec) => ({ spec });
export const keymap = { of: () => ({}) };
export const lineNumbers = () => ({});
export const ViewPlugin = { fromClass: (cls) => ({ cls, spec: "viewPlugin" }) };
