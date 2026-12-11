/**
 * 设置页「高级」折叠（01 · V1-P6，2026-12-07）
 *
 * 为什么单独成文件：设置页的 17 个分区是历史积累，每个分区都在长；真正的痛点是
 * **常用项被预算/阈值/调试项挤到下面**（「追踪与后端」一屏 20 项，第一屏要滚）。
 * 与其重写每个 render 函数，不如渲染完把这些项按名字挪进一个默认收起的 <details>：
 * 控件一个不少、事件监听不动（DOM 移动保留监听），只是默认不占视线。
 *
 * 零 Obsidian 依赖：只用原生 DOM，故可在 jsdom 里直接测。
 */

/**
 * 把 `names` 命中的设置项收进一个默认折叠的「高级」块。
 *
 * - 命中判定用 `.setting-item-name` 的**完整文本**（避免「阈值」这种半截匹配串味）。
 * - 折叠块插在第一个命中项的位置，移动后仍就近于上方常用项。
 * - 一个都没命中时返回 null，不制造空块（分区改名时不至于留个空壳）。
 *
 * @returns 新建的 <details> 元素；未命中时 null
 */
export function collapseAdvancedSettings(
	body: HTMLElement,
	names: string[],
	title = "高级（一般不用改）",
): HTMLElement | null {
	if (!body || !Array.isArray(names) || names.length === 0) return null;
	const want = new Set(names);
	const picked: HTMLElement[] = [];
	for (const el of Array.from(body.querySelectorAll<HTMLElement>(".setting-item"))) {
		const name = el.querySelector(".setting-item-name")?.textContent?.trim() ?? "";
		if (want.has(name)) picked.push(el);
	}
	if (picked.length === 0) return null;

	const details = document.createElement("details");
	details.className = "vc-set-adv";

	const summary = document.createElement("summary");
	summary.className = "vc-set-adv-summary";
	summary.textContent = `${title} · ${picked.length} 项`;
	details.appendChild(summary);

	const inner = document.createElement("div");
	inner.className = "vc-set-adv-body";
	details.appendChild(inner);

	const first = picked[0];
	first.parentNode?.insertBefore(details, first);
	for (const el of picked) inner.appendChild(el);

	return details;
}

/**
 * 设置页「三句话上手」的动作步骤（01 · V1-P4）。
 *
 * 只放三条**会立即出结果**的动作，不放分步教程——教程用一次就烦；
 * 每步一个按钮，点了就有东西看（基线 / 变更日志 / 按日期大纲）。
 * 命令 id 一律以 `vault-changelog:` 前缀走命令面板同一个注册表，
 * 这样「设置页按钮」与「命令面板」永远指向同一份实现。
 */
export interface GettingStartedStep {
	/** 步骤标题（① ② ③ …） */
	label: string;
	/** 一句话说明：这步会产生什么 */
	text: string;
	/** 按钮文案 */
	action: string;
	/** 命令 id（不含插件前缀） */
	command: string;
}

export const GETTING_STARTED_STEPS: GettingStartedStep[] = [
	{
		label: "① 接仓库",
		text: "先给全库建一次基线（千篇约几秒），之后每篇笔记的增删改才算得出来。",
		action: "重建基线",
		command: "rebuild-baseline",
	},
	{
		label: "② 出第一份 changelog",
		text: "打开变更日志，选一天就能看到当天增删改的文件与净增字数。",
		action: "打开变更日志",
		command: "open-changelog-log",
	},
	{
		label: "③ 开时间大纲",
		text: "按日期把全库笔记排成一条线，看哪段时间在写什么。",
		action: "按日期看大纲",
		command: "open-outline-by-date",
	},
];
