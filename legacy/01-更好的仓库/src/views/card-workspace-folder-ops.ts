// 豆包工作 · 卡片工作台文件夹操作（导航标题新建菜单、文件夹增删改移）
// 从 card-workspace-view.ts 拆出：宿主只提供 app / plugin / schedule / invalidateItems / render。
// 编号创建仍完全交给编号引擎，本模块不自行拼号。

import { Menu, Notice, type App } from "obsidian";
import type VaultChangelog from "../main";
import { uniqueVaultPath } from "../core/card-nav";
import { NumberedNoteModal } from "../ui/numbered-note-modal";
import { promptText } from "../ui/prop-bulk-actions";

export interface FolderOpsHost {
	app: App;
	getPlugin(): VaultChangelog;
	schedule(): void;
	invalidateItems(): void;
	render(): void;
}

function uniquePath(host: FolderOpsHost, folder: string, base: string, ext: string): string {
	return uniqueVaultPath(
		(p) => !!host.app.vault.getAbstractFileByPath(p),
		folder,
		base,
		ext,
	);
}

/** 导航标题行的「新建」菜单：落点是当前文件夹范围或库根。 */
export function openCreateMenu(host: FolderOpsHost, folder: string, ev: MouseEvent): void {
	const menu = new Menu();
	menu.addItem((i) =>
		i
			.setTitle(`新建笔记${folder ? `（${folder}）` : "（库根）"}`)
			.setIcon("file-plus")
			.onClick(() => void createNoteInFolder(host, folder)),
	);
	menu.addItem((i) =>
		i
			.setTitle("新建编号笔记…")
			.setIcon("list-ordered")
			.onClick(() => void createNumberedNoteInFolder(host, folder)),
	);
	menu.addItem((i) =>
		i
			.setTitle("新建编号文件夹…")
			.setIcon("folder-plus")
			.onClick(() => void createNumberedFolderInFolder(host, folder)),
	);
	menu.addItem((i) =>
		i
			.setTitle("新建子文件夹")
			.setIcon("folder-plus")
			.onClick(() => void createSubFolder(host, folder)),
	);
	// 同一 tick 同步弹会被 click 收尾立刻关掉（菜单"闪一下就没"），下一轮再弹
	window.setTimeout(() => menu.showAtMouseEvent(ev), 0);
}

export async function createNoteInFolder(host: FolderOpsHost, folder: string): Promise<void> {
	const name = await promptText(host.getPlugin(), { title: "新建笔记", label: "笔记名称（不含扩展名）", initial: "未命名" });
	if (name === null) return;
	const base = name.trim() || "未命名";
	const path = uniquePath(host, folder, base, ".md");
	try {
		const file = await host.app.vault.create(path, "");
		await host.app.workspace.getLeaf(false).openFile(file);
	} catch (e) {
		new Notice("新建笔记失败：" + (e instanceof Error ? e.message : String(e)));
	}
}

/** 「新建编号笔记」：模态负责标题 + 实时落点 + 同级条目 + 编号根状态。 */
export async function createNumberedNoteInFolder(host: FolderOpsHost, folder: string): Promise<void> {
	new NumberedNoteModal(host.getPlugin(), folder, () => {
		host.invalidateItems();
		host.render();
	}).open();
}

/** 「新建编号文件夹」：同样交给编号引擎，不自行拼号。 */
export async function createNumberedFolderInFolder(host: FolderOpsHost, folder: string): Promise<void> {
	const { createNumberedChild, confirmCascadeSteps } = await import("../commands/auto-organize");
	const { promptNewNumbered } = await import("../ui/new-numbered-modal");
	const title = await promptNewNumbered(host.app, {
		title: "新建编号文件夹",
		placeholder: "输入标题（不要填编号）",
	});
	if (title === null) return;
	const cfg = host.getPlugin().settings.autoOrganize.numbering;
	const res = await createNumberedChild(host.getPlugin(), folder, cfg, false, title, (s) =>
		confirmCascadeSteps(host.getPlugin(), s),
	);
	if (!res.ok) {
		new Notice(res.reason ?? "已取消。");
		return;
	}
	new Notice(`已新建编号文件夹：${res.path}`);
	host.invalidateItems();
	host.render();
}

export async function createSubFolder(host: FolderOpsHost, folder: string): Promise<void> {
	const name = await promptText(host.getPlugin(), { title: "新建子文件夹", label: "文件夹名称", initial: "新建文件夹" });
	if (name === null) return;
	const base = name.trim() || "新建文件夹";
	const path = uniquePath(host, folder, base, "");
	try {
		await host.app.vault.createFolder(path);
		host.schedule();
	} catch (e) {
		new Notice("新建文件夹失败：" + (e instanceof Error ? e.message : String(e)));
	}
}

export async function renameFolder(host: FolderOpsHost, folder: string): Promise<void> {
	const old = folder.split("/").pop() ?? folder;
	const name = await promptText(host.getPlugin(), { title: "重命名文件夹", label: "文件夹名称", initial: old });
	if (name === null) return;
	const base = name.trim();
	if (!base || base === old) return;
	const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
	const target = parent ? parent + "/" + base : base;
	try {
		const af = host.app.vault.getAbstractFileByPath(folder);
		if (af) await host.app.vault.rename(af, target);
		host.schedule();
	} catch (e) {
		new Notice("重命名失败：" + (e instanceof Error ? e.message : String(e)));
	}
}

export async function moveFolder(host: FolderOpsHost, folder: string): Promise<void> {
	const target = await promptText(host.getPlugin(), { title: "移动文件夹", label: "目标父文件夹路径（留空 = 库根）", initial: "" });
	if (target === null) return;
	const parent = (target.trim() || "").replace(/\/+$/, "");
	if (parent === folder || parent.startsWith(folder + "/")) {
		new Notice("不能移动到自身或其子文件夹");
		return;
	}
	const base = folder.split("/").pop() ?? folder;
	const dest = parent ? parent + "/" + base : base;
	try {
		const af = host.app.vault.getAbstractFileByPath(folder);
		if (af) await host.app.vault.rename(af, dest);
		host.schedule();
	} catch (e) {
		new Notice("移动失败：" + (e instanceof Error ? e.message : String(e)));
	}
}

export async function deleteFolder(host: FolderOpsHost, folder: string): Promise<void> {
	if (!window.confirm(`确定删除文件夹「${folder}」及其全部内容？`)) return;
	try {
		const af = host.app.vault.getAbstractFileByPath(folder);
		if (af) await host.app.vault.delete(af, true);
		host.schedule();
	} catch (e) {
		new Notice("删除失败：" + (e instanceof Error ? e.message : String(e)));
	}
}

/** 把 src 文件夹移入 target 下（库根 target="" 时移到根）。 */
export async function moveFolderTo(host: FolderOpsHost, src: string, target: string): Promise<void> {
	const base = src.split("/").pop() ?? src;
	const dest = target ? target + "/" + base : base;
	try {
		const af = host.app.vault.getAbstractFileByPath(src);
		if (af) await host.app.vault.rename(af, dest);
		host.schedule();
	} catch (e) {
		new Notice("移动失败：" + (e instanceof Error ? e.message : String(e)));
	}
}