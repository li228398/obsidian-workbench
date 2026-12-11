import { App, FuzzySuggestModal, TFile } from "obsidian";
import { HeadingInfo } from "./types";
import { swallow } from './swallow'

/**
 * 标题选择器：用于「重新链接」——书签失效后，让用户手动挑一个新的标题位置。
 * 复用 Obsidian 自带的模糊搜索弹窗，样式与快速切换器一致，无需自己实现匹配。
 */
export class HeadingSuggester extends FuzzySuggestModal<HeadingInfo> {
    private items: HeadingInfo[];
    private onChoose: (h: HeadingInfo) => void;

    constructor(app: App, items: HeadingInfo[], onChoose: (h: HeadingInfo) => void) {
        super(app);
        this.items = items;
        this.onChoose = onChoose;
        this.setPlaceholder("搜索标题，重新链接到…");
    }

    getItems(): HeadingInfo[] {
        return this.items;
    }

    getItemText(item: HeadingInfo): string {
        const file = item.filePath.split("/").pop() ?? item.filePath;
        const parent = item.level > 1 ? "（子标题）" : "";
        return `${item.original} — ${file}${parent}`;
    }

    onChooseItem(item: HeadingInfo): void {
        this.onChoose(item);
    }
}

/** 硬锚点注释 `%%hd-bm:<id>%%`，与 bookmark-store.writeAnchor 写入的格式一一对应 */
export const ANCHOR_PREFIX = "%%hd-bm:";
export const ANCHOR_SUFFIX = "%%";

/** 在文件中查找硬锚点所在行号（找不到返回 -1） */
export function findAnchorLine(content: string, id: string): number {
    const marker = `${ANCHOR_PREFIX}${id}${ANCHOR_SUFFIX}`;
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim() === marker) return i;
    }
    return -1;
}

/**
 * 全库查找硬锚点（书签被剪切到别的文件时靠它找回）。
 * 代价是逐个读文件，因此**只在用户手动触发「重新链接」时调用**，不放进自动解析。
 */
export async function findAnchorGlobally(
    app: App,
    id: string
): Promise<{ filePath: string; line: number } | null> {
    const files = app.vault.getMarkdownFiles();
    for (const file of files) {
        if (!(file instanceof TFile)) continue;
        try {
            const content = await app.vault.cachedRead(file);
            const line = findAnchorLine(content, id);
            if (line >= 0) return { filePath: file.path, line };
        } catch (e) {
          // 单个文件读失败不影响其它文件
          swallow('heading-suggester:silent', e)
        }
    }
    return null;
}
