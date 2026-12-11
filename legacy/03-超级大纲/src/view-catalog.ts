/**
 * 超级大纲视图目录（2026-11-18）
 *
 * 只供「侧栏 ☰ 同位置视图」等导航使用。视图注册 / 卸载清理仍以 main.ts 的
 * ALL_VIEW_TYPES 为唯一来源（scripts/verify-nav.cjs 按字面量清单核对），
 * 这里不重复注册任何视图，只补 metadata：name / icon / side。
 */
import { WORD_COUNT_VIEW_TYPE } from "./word-count-view";
import { DUP_BROWSER_VIEW_TYPE } from "./duplicate-browser-view";
import { TASK_VIEW_TYPE } from "./task-view";
import { BOOKMARK_VIEW_TYPE } from "./bookmark-view";
import { FOLDER_OUTLINE_VIEW_TYPE } from "./folder-outline-view";
import { LINK_CHECKUP_VIEW_TYPE } from "./link-checkup-view";
import { AUTHOR_VIEW_TYPE } from "./author-summary-view";
import { BOOK_ENTRY_VIEW_TYPE } from "./book-entry-view";
import { OUTLINE_BOARD_VIEW_TYPE } from "./outline-board-view";
import { HEALTH_CENTER_VIEW_TYPE } from "./health-center-view";

export type ViewSide = "right" | "main";

export interface ViewMeta {
	type: string;
	name: string;
	icon: string;
	side: ViewSide;
}

/** 与 launcher-menu.ts 的 LAUNCHER_VIEWS 名称保持一致，不另造一套中文名。 */
export const OUTLINE_VIEW_CATALOG: ViewMeta[] = [
	{ type: FOLDER_OUTLINE_VIEW_TYPE, name: "书籍大纲", icon: "book-open", side: "right" },
	{ type: WORD_COUNT_VIEW_TYPE, name: "大纲字数统计", icon: "hash", side: "right" },
	{ type: DUP_BROWSER_VIEW_TYPE, name: "重复大纲浏览器", icon: "copy", side: "right" },
	{ type: BOOKMARK_VIEW_TYPE, name: "大纲收藏面板", icon: "bookmark", side: "right" },
	// 2026-12-10：两个体检在目录里也是一条 —— 页签不是视图，不各占一格。
	{ type: LINK_CHECKUP_VIEW_TYPE, name: "链接体检", icon: "link-2", side: "right" },
	{ type: AUTHOR_VIEW_TYPE, name: "作者汇总", icon: "user", side: "right" },
	{ type: BOOK_ENTRY_VIEW_TYPE, name: "短书籍", icon: "book", side: "right" },
	{ type: TASK_VIEW_TYPE, name: "最近 7 天任务视图", icon: "check-square", side: "main" },
	{ type: OUTLINE_BOARD_VIEW_TYPE, name: "大纲看板（全库）", icon: "layout-grid", side: "main" },
	{ type: HEALTH_CENTER_VIEW_TYPE, name: "体检中心", icon: "activity", side: "main" },
];

export const RIGHT_VIEW_CATALOG: ViewMeta[] = OUTLINE_VIEW_CATALOG.filter((v) => v.side === "right");
