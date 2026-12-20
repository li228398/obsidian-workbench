// 豆包工作 · 卡片工作台批量操作条（工具栏第二行）
// 从 card-workspace-view.ts 拆出：只负责 DOM 与菜单装配，具体批量动作全部回调宿主。

import { Menu, setIcon, type TFile } from "obsidian";

export type BatchMenuEntry = { t: string; i: string; run: () => void } | { sep: true };

export interface BatchStripHost {
	selectedCount(): number;
	selectAll(): void;
	clearSelection(): void;
	batchProps(kind: "tag" | "property", mode: "add" | "delete" | "set" | "rename"): void;
	batchMove(): Promise<void>;
	openBatchRename(): void;
	batchMerge(): Promise<void>;
	openSelectedFirst(): void;
	batchSevenItems(files: () => TFile[]): BatchMenuEntry[];
	selectedFiles(): TFile[];
	batchDelete(): Promise<void>;
	enterOnlySelected(): void;
}

/** 批量操作条（工具栏第二行）。 */
export function renderBatchStrip(host: BatchStripHost, main: HTMLElement): void {
	const strip = main.createDiv({ cls: "vc-cw-batch-strip" });
	const mk = (label: string, icon: string, onClick: () => void, warn = false): void => {
		const b = strip.createEl("button", { cls: "vc-cw-bi" + (warn ? " is-warn" : "") });
		setIcon(b.createSpan({ cls: "vc-cw-bi-ico" }), icon);
		b.createSpan({ text: label });
		b.addEventListener("click", onClick);
	};
	// 下拉入口：一个按钮占位，点开把该分类下的操作全部摊开，
	// 解决「标签…／属性… 看不出能干什么」。
	const mkMenu = (label: string, icon: string, items: BatchMenuEntry[]): void => {
		const b = strip.createEl("button", { cls: "vc-cw-bi" });
		setIcon(b.createSpan({ cls: "vc-cw-bi-ico" }), icon);
		b.createSpan({ text: label });
		b.createSpan({ cls: "vc-cw-bi-caret" });
		b.setAttribute("aria-label", `${label}：批量操作`);
		b.addEventListener("click", (ev) => {
			const menu = new Menu();
			for (const it of items) {
				if ("sep" in it) {
					menu.addSeparator();
					continue;
				}
				menu.addItem((mi) => mi.setTitle(it.t).setIcon(it.i).onClick(() => it.run()));
			}
			menu.showAtMouseEvent(ev);
		});
	};
	mk("全选", "check-square", () => host.selectAll());
	mk("清除", "x", () => host.clearSelection());
	// 标签 / 属性：摊开成下拉，四个操作一眼可见（原来两个按钮都只做「添加」）
	mkMenu("标签", "tag", [
		{ t: "添加标签", i: "plus", run: () => host.batchProps("tag", "add") },
		{ t: "删除标签", i: "minus", run: () => host.batchProps("tag", "delete") },
		{ t: "重命名标签", i: "pencil", run: () => host.batchProps("tag", "rename") },
	]);
	mkMenu("属性", "list", [
		{ t: "添加属性", i: "plus", run: () => host.batchProps("property", "add") },
		{ t: "删除属性（可按值匹配）", i: "minus", run: () => host.batchProps("property", "delete") },
		{ t: "修改属性值", i: "pencil", run: () => host.batchProps("property", "set") },
		{ t: "重命名属性", i: "pencil", run: () => host.batchProps("property", "rename") },
	]);
	mk("移动…", "folder-input", () => void host.batchMove());
	// 收纳（2026-10-23 工程债）：批量条直给项收敛到 7 个以内，
	// 新增/低频操作一律进「更多…」，防误触也防一行排不下。
	mkMenu("更多", "more-horizontal", [
		// 只改标题文字，走 applyOrganize → 双链更新 + 可撤销
		{ t: "重命名文件名…", i: "pencil-line", run: () => host.openBatchRename() },
		// 多篇整篇并入一篇，先汇总预览再执行
		{ t: "合并到一篇…", i: "combine", run: () => void host.batchMerge() },
		// 打开锚点/第一篇（默认点卡片就是打开，这是勾选后的快捷入口）
		{ t: "打开第一篇", i: "external-link", run: () => host.openSelectedFirst() },
		// 批量七项（2026-12-19）：阅读状态/优先级/补日期/编号重排/加拆双链/导出清单
		{ sep: true },
		...host.batchSevenItems(() => host.selectedFiles()),
	]);
	mk("删除", "trash-2", () => void host.batchDelete(), true);
	const right = strip.createDiv({ cls: "vc-cw-batch-right" });
	const count = right.createSpan({ cls: "vc-cw-batch-count" });
	count.appendText("已选 ");
	count.createSpan({ cls: "vc-cw-selcount", text: String(host.selectedCount()) });
	count.appendText(" 篇");
	const back = right.createEl("button", { cls: "vc-cw-bi" });
	setIcon(back.createSpan({ cls: "vc-cw-bi-ico" }), "list-checks");
	back.createSpan({ text: "返回已选" });
	back.addEventListener("click", () => host.enterOnlySelected());
}