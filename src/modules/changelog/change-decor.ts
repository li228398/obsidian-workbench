// 豆包工作 · 变更总览条的「编辑器内联 diff」持久行装饰（2026-12-25）
//
// 背景：总览条原先只有条上的色块与 1.2s 闪一下的联动高亮；离开那一瞬，正文里
// 就看不出哪些行相对基线改过了。这里把同一份 computeAddedRanges 结果常驻为
// CM6 行装饰：绿 = 新增、黄 = 行内小改写、琥珀 = 复制/移动。与总览条共用
// 一次 recompute（单一数据源），对比历史版本时也自动改成「当前稿 vs 所选版本」。
//
// 只加 Decoration.line，不改文档、不进历史；行数超阈值时放弃背景、保留总览条。

import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import type { MarkRange } from "./ports/01/core/change-marks";

/** 与总览条同一口径的逐行标记上限：全篇新增超 800 行时只保留总览条色块。 */
const MAX_MARKED_LINES = 800;

export const setChangeDecor = StateEffect.define<DecorationSet>();

export const changeDecorField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, tr) {
		value = value.map(tr.changes);
		for (const e of tr.effects) {
			if (e.is(setChangeDecor)) value = e.value;
		}
		return value;
	},
	provide: (f) => EditorView.decorations.from(f),
});

/** 注册到编辑器扩展的数组：StateField 必须挂上，否则 dispatch 无处落。 */
export const changeDecorExtension = [changeDecorField];

/**
 * 把总览条算出的改动段写成编辑器行装饰。
 * @param label 基线说明（日期 · 版本号 / 正在对比第 N 版），写进行 title 供悬停查看。
 */
export function applyChangeDecor(view: EditorView, ranges: MarkRange[], label?: string): void {
	const doc = view.state.doc;
	if (!ranges.length) {
		clearChangeDecor(view);
		return;
	}
	let marked = 0;
	for (const r of ranges) marked += r.end - r.start + 1;
	if (marked > MAX_MARKED_LINES) {
		clearChangeDecor(view);
		return;
	}
	const builder = new RangeSetBuilder<Decoration>();
	const base = label || "基线";
	for (const r of ranges) {
		const cls = r.dup ? "vc-ediff-dup" : r.mod ? "vc-ediff-mod" : "vc-ediff-add";
		const title = r.dup
			? `${base}：本次移动 / 复制（与基线重复）`
			: r.mod
				? `${base}：这行做了行内小改动`
				: `${base}：本次新增 / 修改`;
		const deco = Decoration.line({ attributes: { class: cls, title } });
		for (let ln = r.start; ln <= r.end; ln++) {
			if (ln < 0 || ln >= doc.lines) continue;
			const from = doc.line(ln + 1).from;
			builder.add(from, from, deco);
		}
	}
	view.dispatch({ effects: setChangeDecor.of(builder.finish()) });
}

/** 清空当前编辑器的内联 diff 行装饰（无基线 / 与基线一致 / 关闭总览条）。 */
export function clearChangeDecor(view: EditorView): void {
	if (!view.state.field(changeDecorField, false)) return;
	// 已经为空就不必再 dispatch，避免每次开关/切文件时多一轮无意义的重绘。
	const cur = view.state.field(changeDecorField);
	if (!cur || cur.size === 0) return;
	view.dispatch({ effects: setChangeDecor.of(Decoration.none) });
}