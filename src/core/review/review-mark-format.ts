// 豆包工作 · 验收标记文本格式（纯逻辑，可单测，2026-12-26）
// 面板的「复制」按钮把单条标记复制成可直接粘贴的 Markdown；
// 报告清单复用同一套字段顺序，避免两处口径漂移。

export interface ReviewMarkLike {
	selector: string;
	label: string;
	view?: string;
	note?: string;
}

/** 单条标记的粘贴文本（备注 + 位置三行，方便只反馈一个问题）。 */
export function formatSingleReviewMark(m: ReviewMarkLike): string {
	const note = (m.note ?? "").trim() || "（未填写备注）";
	const view = (m.view ?? "").trim() || "未知";
	const label = (m.label ?? "").trim() || "（未记录）";
	const selector = (m.selector ?? "").trim();
	const lines = [`**${note}**`, `- 视图：${view}`, `- 元素：${label}`];
	if (selector) lines.push(`- 选择器：\`${selector}\``);
	return lines.join("\n");
}

/** 报告里的单条编号项（可附加标记前操作）。 */
export function formatReviewMarkListItem(
	m: ReviewMarkLike,
	index: number,
	beforeActions?: readonly string[],
): string {
	const note = (m.note ?? "").trim() || "（未填写备注）";
	const lines = [
		`${index + 1}. **${note}**`,
		`   - 视图：${(m.view ?? "").trim() || "未知"}`,
		`   - 元素：${(m.label ?? "").trim() || "（未记录）"}`,
		`   - 选择器：\`${(m.selector ?? "").trim()}\``,
	];
	if (beforeActions?.length) lines.push(`   - 标记前操作：${beforeActions.join(" → ")}`);
	return lines.join("\n");
}