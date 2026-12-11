/**
 * 编辑工具栏 · 纯数据层（零 Obsidian 依赖，可单测）
 *
 * 只负责：默认命令集、配置净化、树/平铺转换。
 * 真正执行一律走 app.commands.executeCommandById(id) —— 不重造任何格式算法。
 */

export interface ToolbarCommand {
    id: string;
    /** 显示名；留空则用命令注册表里的名字 */
    name?: string;
    /** lucide 图标名；留空则不画图标 */
    icon?: string;
    /** 一层子菜单（H3~H6、列表族等），不再递归更深 */
    children?: ToolbarCommand[];
}

/** 默认命令：撤销/重做 + 常用格式 + 用户点名的日期/时间/查找替换；末尾一个标题等级合集。
 *  运行时按命令注册表校验，缺的自动灰显，不会误执行。Templates 核心插件关掉时日期/时间会灰。 */
export const DEFAULT_TOOLBAR_COMMANDS: ToolbarCommand[] = [
    { id: "editor:undo", icon: "undo" },
    { id: "editor:redo", icon: "redo" },
    { id: "editor:toggle-bold", icon: "bold" },
    { id: "editor:toggle-italics", icon: "italic" },
    { id: "editor:toggle-strikethrough", icon: "strikethrough" },
    { id: "editor:toggle-highlight", icon: "highlighter" },
    { id: "editor:insert-wikilink", icon: "link" },
    { id: "editor:insert-table", icon: "table" },
    { id: "editor:toggle-bullet-list", icon: "list" },
    { id: "editor:toggle-checklist-status", icon: "check-square" },
    { id: "templates:insert-current-date", icon: "calendar-days" },
    { id: "templates:insert-current-time", icon: "clock" },
    { id: "editor:open-search-replace", icon: "search" },
    {
        id: "group:heading-levels",
        name: "更多标题等级",
        icon: "heading",
        children: [
            { id: "editor:set-heading-3", name: "标题 3" },
            { id: "editor:set-heading-4", name: "标题 4" },
            { id: "editor:set-heading-5", name: "标题 5" },
            { id: "editor:set-heading-6", name: "标题 6" },
            { id: "editor:set-heading-0", name: "正文" },
        ],
    },
];

/** 工具栏直给按钮上限；再多就该进子菜单/⋯，否则一行放不下。 */
export const MAX_TOOLBAR_ITEMS = 40;

export interface ToolbarVisibility {
    enabled: boolean;
    collapsed: boolean;
    mobileVisible: boolean;
}

/**
 * 「编辑工具栏：收起 / 展开」命令的单一口径（2026-11-24）。
 * 旧实现只翻 collapsed：若总开关被关掉、或移动端"默认显示"被关，命令看似执行了，
 * 但工具条依旧不存在 —— 用户表现为"工具栏不见了，命令唤回也看不到"。
 * 现在只要当前处于任何一种隐藏状态，第一条命令就整体恢复并展开；已经可见时再点才收起。
 */
export function nextToolbarVisibility(
    s: ToolbarVisibility,
    mobile: boolean
): { state: ToolbarVisibility; restored: boolean } {
    const hidden = !s.enabled || s.collapsed || (mobile && !s.mobileVisible);
    if (hidden) {
        return {
            state: { enabled: true, collapsed: false, mobileVisible: true },
            restored: true,
        };
    }
    return { state: { ...s, collapsed: true }, restored: false };
}

function cleanOne(raw: unknown, depth: number): ToolbarCommand | null {
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim() : "";
    if (!id) return null;
    const item: ToolbarCommand = { id };
    if (typeof o.name === "string" && o.name.trim()) item.name = o.name.trim();
    if (typeof o.icon === "string" && o.icon.trim()) item.icon = o.icon.trim();
    if (depth === 0 && Array.isArray(o.children)) {
        const children: ToolbarCommand[] = [];
        const childIds = new Set<string>();
        for (const c of o.children) {
            const clean = cleanOne(c, 1);
            if (!clean || childIds.has(clean.id)) continue;
            childIds.add(clean.id);
            children.push(clean);
        }
        if (children.length) item.children = children;
    }
    return item;
}

/** 从 data.json 读到的任意值净化成可用列表；空/坏配置回退默认值。 */
export function sanitizeToolbarCommands(raw: unknown): ToolbarCommand[] {
    const out: ToolbarCommand[] = [];
    const seen = new Set<string>();
    if (Array.isArray(raw)) {
        for (const r of raw) {
            const item = cleanOne(r, 0);
            if (!item || seen.has(item.id)) continue;
            seen.add(item.id);
            out.push(item);
            if (out.length >= MAX_TOOLBAR_ITEMS) break;
        }
    }
    return out.length ? out : DEFAULT_TOOLBAR_COMMANDS.map((c) => ({ ...c }));
}

/** 顶层 id + 子菜单 id 全部去重（子菜单里重复的丢掉）。 */
export function flattenToolbarCommands(items: ToolbarCommand[]): ToolbarCommand[] {
    const out: ToolbarCommand[] = [];
    const seen = new Set<string>();
    for (const item of items) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            out.push(item);
        }
        for (const child of item.children ?? []) {
            if (seen.has(child.id)) continue;
            seen.add(child.id);
            out.push(child);
        }
    }
    return out;
}

/** 上移/下移：越界时原样返回新数组，调用方永远拿到不可变结果。 */
export function moveToolbarItem(items: ToolbarCommand[], index: number, delta: number): ToolbarCommand[] {
    const next = items.slice();
    const target = index + delta;
    if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
}
