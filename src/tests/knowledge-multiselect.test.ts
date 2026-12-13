// M3-67 · 多段选择（标记起点 / 完成）的状态机单测。
//
// 钉三件事：
//   ① 没有活动 Markdown 视图时给提示、**不留起点**（否则下一次点击会走「完成」分支去建空块）；
//   ② 有视图时标记起点成立，`hasMultiSelectMark()` 能查到；
//   ③ 复位（切 leaf / 取消）真的把起点清掉。
//
// 不测「完成选择」的完整链路：它要真编辑器 + AddBlockModal + 写库，属实机验证范围（已挂账）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { markSelectionStart, hasMultiSelectMark, resetMultiSelectMark } = await import(
  "../modules/knowledge/ports/02/multiSelect.ts"
);

function hostWithView(view: unknown): never {
  return { app: { workspace: { getActiveViewOfType: () => view } } } as never;
}

test("无活动编辑器：不留起点（下次不会误走「完成」分支）", () => {
  resetMultiSelectMark();
  markSelectionStart(hostWithView(null));
  assert.equal(hasMultiSelectMark(), false);
});

test("有活动编辑器：标记起点成立，复位后清空", () => {
  resetMultiSelectMark();
  const view = {
    editor: { getCursor: () => ({ line: 4, ch: 0 }), cm: undefined },
    file: { path: "卷一·台地总述.md" },
  };
  markSelectionStart(hostWithView(view));
  assert.equal(hasMultiSelectMark(), true, "标记起点后应处于「已有起点」状态");

  resetMultiSelectMark();
  assert.equal(hasMultiSelectMark(), false, "复位后起点应清空");
});
