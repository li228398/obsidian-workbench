// 豆包工作 · 卡片工作台拖拽交互（文件夹行 HTML5 drag）
// 从 card-workspace-view.ts 拆出：只依赖宿主提供的拖拽态读写与 moveFolderTo 回调，
// 自身/子孙落点非法时不高亮、不接收。

export interface FolderDragHost {
	getDragFolder(): string | null;
	setDragFolder(path: string | null): void;
	moveFolderTo(src: string, target: string): Promise<void>;
}

export function attachFolderDrag(host: FolderDragHost, row: HTMLElement, folder: string): void {
	row.setAttr("draggable", "true");
	row.addEventListener("dragstart", (ev) => {
		ev.stopPropagation();
		host.setDragFolder(folder);
		row.addClass("is-dragging");
		ev.dataTransfer?.setData("text/plain", folder);
		if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
	});
	row.addEventListener("dragend", () => {
		host.setDragFolder(null);
		row.removeClass("is-dragging");
	});
	row.addEventListener("dragover", (ev) => {
		const cur = host.getDragFolder();
		if (!cur || cur === folder || folder.startsWith(cur + "/")) return;
		ev.preventDefault();
		row.addClass("is-drop-target");
	});
	row.addEventListener("dragleave", () => row.removeClass("is-drop-target"));
	row.addEventListener("drop", (ev) => {
		ev.preventDefault();
		ev.stopPropagation();
		row.removeClass("is-drop-target");
		const src = host.getDragFolder();
		host.setDragFolder(null);
		if (!src || src === folder || folder.startsWith(src + "/")) return;
		void host.moveFolderTo(src, folder);
	});
}