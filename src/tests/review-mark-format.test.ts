import test from "node:test";
import assert from "node:assert/strict";
import {
	formatReviewMarkListItem,
	formatSingleReviewMark,
} from "../core/review/review-mark-format.ts";

test("formatSingleReviewMark：单条可粘贴文本含备注/视图/元素/选择器", () => {
	const text = formatSingleReviewMark({
		note: "检索台头部被压扁",
		view: "workbench-changelog-search-console",
		label: "div.wb-hcard__title「检索台」",
		selector: "div[data-wb-view='workbench-changelog-search-console'] .wb-hcard",
	});
	assert.equal(
		text,
		[
			"**检索台头部被压扁**",
			"- 视图：workbench-changelog-search-console",
			"- 元素：div.wb-hcard__title「检索台」",
			"- 选择器：`div[data-wb-view='workbench-changelog-search-console'] .wb-hcard`",
		].join("\n"),
	);
});

test("formatSingleReviewMark：空字段兜底", () => {
	const text = formatSingleReviewMark({ selector: "", label: "", note: "" });
	assert.equal(text, ["**（未填写备注）**", "- 视图：未知", "- 元素：（未记录）"].join("\n"));
});

test("formatReviewMarkListItem：编号 + 可选标记前操作", () => {
	const m = { note: "按钮被裁", view: "检索台", label: "button", selector: ".x" };
	assert.equal(
		formatReviewMarkListItem(m, 1, ["点击 a", "按键 Enter"]),
		["2. **按钮被裁**", "   - 视图：检索台", "   - 元素：button", "   - 选择器：`.x`", "   - 标记前操作：点击 a → 按键 Enter"].join(
			"\n",
		),
	);
	assert.equal(formatReviewMarkListItem(m, 0).includes("标记前操作"), false);
});