/**
 * 批量七项（2026-12-19 拍板落地）—— 纯逻辑层。
 *
 * 七项：批量设阅读状态 / 批量归档 / 批量补日期 / 编号重排 /
 *       批量加·拆双链 / 批量优先级 / 批量导出清单。
 *
 * 分层约定：本文件只放**可单测的纯函数**（零 Obsidian 依赖）；
 * 执行器（读写 vault / frontmatter）留在 card-workspace-view 的私有方法里，
 * UI 菜单挂在批量条「更多…」下拉与文件夹行 ⋯ 菜单（移动端同一入口可点）。
 *
 * 编号重排遵循 core/auto-number 的铁律：未编号文件完全隐形，绝不塞号；
 * 只拉直**已编号**文件的末段序号，前缀/标题/分隔符/扩展名原样保留。
 */
import { applySeq, parseName, type NumberingOptions } from "../core/auto-number.ts";

// ─────────────────────────── 编号重排 ───────────────────────────

export interface RenumberPlanItem {
	/** 原文件名（不含目录） */
	from: string;
	/** 新文件名（不含目录） */
	to: string;
}

/**
 * 按给定顺序把**同一目录内**文件的末段序号拉直为 1..N（纯计算）。
 *
 * - 只动「已编号」文件（parseName 命中的）；未编号 = 隐形，跳过不塞号（引擎铁律）。
 * - 前缀（除末段外）与标题、分隔符、扩展名全部原样保留。
 * - 不同前缀（如 2.1.x 与 2.2.x）互不干扰，各自独立拉直。
 * - 返回值只含「名字有变化」的项；调用方按 from→to 两阶段改名防交换冲突。
 *
 * @param names 同一目录内的文件名列表，**数组顺序即目标顺序**（调用方传当前显示顺序）。
 */
export function buildRenumberPlan(
	names: string[],
	isFile: boolean,
	opts: Partial<NumberingOptions> = {},
): RenumberPlanItem[] {
	const groups = new Map<string, { name: string; prefix: number[] }[]>();
	for (const name of names) {
		const parsed = parseName(name, isFile, opts);
		if (!parsed.digits || parsed.digits.length === 0) continue;
		const prefix = parsed.digits.slice(0, -1);
		const key = prefix.join(".");
		const g = groups.get(key) ?? [];
		g.push({ name, prefix });
		groups.set(key, g);
	}
	const out: RenumberPlanItem[] = [];
	for (const g of groups.values()) {
		g.forEach((it, idx) => {
			const to = applySeq(it.name, isFile, [...it.prefix, idx + 1], opts);
			if (to !== it.name) out.push({ from: it.name, to });
		});
	}
	return out;
}

// ─────────────────────────── 双链加/拆 ───────────────────────────

function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 追加指向 target 的双链（正文末尾补一行 `- [[target]]`）。
 * 已有指向目标的双链（含别名形态 [[target|x]]）则幂等不动。
 */
export function addBacklink(
	content: string,
	target: string,
): { content: string; changed: boolean } {
	const has = new RegExp(`\\[\\[${escapeRe(target)}(?:\\||\\]\\])`).test(content);
	if (has) return { content, changed: false };
	const sep = content.length === 0 || content.endsWith("\n") ? "" : "\n";
	return { content: `${content}${sep}- [[${target}]]\n`, changed: true };
}

/**
 * 移除指向 target 的双链：
 * ① 整行仅含该链接（允许列表符前缀）→ 删行；
 * ② 行内混排链接 → 拆掉标记保留别名（无别名保留目标名）。
 * 返回 removed = 被处理的链接个数（行内逐个计）。
 */
export function removeBacklinks(
	content: string,
	target: string,
): { content: string; removed: number } {
	const esc = escapeRe(target);
	const lineRe = new RegExp(`^\\s*(?:[-*+]\\s+)?\\[\\[${esc}(?:\\|[^\\]]*)?\\]\\]\\s*$`);
	let removed = 0;
	const lines = content.split("\n").filter((ln) => {
		if (!lineRe.test(ln)) return true;
		removed++;
		return false;
	});
	let text = lines.join("\n");
	text = text.replace(new RegExp(`\\[\\[${esc}\\|([^\\]]*)\\]\\]`, "g"), (_m, alias: string) => {
		removed++;
		return alias;
	});
	text = text.replace(new RegExp(`\\[\\[${esc}\\]\\]`, "g"), () => {
		removed++;
		return target;
	});
	return { content: text, removed };
}

// ─────────────────────────── 导出清单 ───────────────────────────

export interface ExportRow {
	title: string;
	path: string;
	words: number;
	/** 阅读状态（未读/在读/已读） */
	status: string;
	/** 阅读优先级（优先/普通），无则空串 */
	priority: string;
}

/** 批量导出清单的 markdown 正文（表格形态，date 形如 2026-12-19）。 */
export function buildExportList(rows: ExportRow[], date: string): string {
	const head = `# 批量清单（${date}）\n\n共 ${rows.length} 篇。\n`;
	if (!rows.length) return head;
	const lines = rows.map(
		(r) =>
			`| [[${r.title}]] | ${r.path} | ${r.words} | ${r.status} | ${r.priority || "—"} |`,
	);
	return [
		head,
		"| 笔记 | 路径 | 字数 | 阅读状态 | 优先级 |",
		"| --- | --- | --- | --- | --- |",
		...lines,
		"",
	].join("\n");
}
