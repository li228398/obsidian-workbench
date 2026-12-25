import type { App, TFile } from "obsidian";

/**
 * 插件自动生成 / 维护的 Markdown 文件的 frontmatter 标记键。
 * 与 outline `backup-md.ts`（大纲收藏备份）及 knowledge `composeService.ts`（一键成文/成书）约定保持一致；
 * 这里只做批量操作的「防误伤」判定，不改变各模块自己的索引/体检跳过逻辑。
 */
const PLUGIN_GENERATED_KEYS = ["outline-bookmark-backup", "hb-generated"] as const;

/** 该文件是否属于插件自动生成/维护、不应参与批量重命名 / 移动 / 删除 / 改属性的对象。 */
export function isBulkProtected(app: App, file: TFile): boolean {
	const cache = app.metadataCache.getFileCache(file);
	const fm = cache?.frontmatter as Record<string, unknown> | undefined;
	if (!fm) return false;
	return PLUGIN_GENERATED_KEYS.some((key) => {
		const v = fm[key];
		if (v === true) return true;
		if (typeof v === "string") {
			const s = v.trim().toLowerCase();
			return s === "true" || s.length > 0;
		}
		return false;
	});
}