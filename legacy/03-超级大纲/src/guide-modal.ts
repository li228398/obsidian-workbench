import { App, Modal, TFile, Notice, setIcon } from "obsidian";
import type HeadingDuplicatePlugin from "./main";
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
import { makeKeyboardActivatable, enableListArrowNav, getPluginCommandIds, resolveCommandId } from "./utils";

interface GuideItem {
    /** 显示名 */
    label: string;
    /** 一句话说明（也参与搜索） */
    desc: string;
    /** lucide 图标名（参照仓库变动插件的 FunctionMenuModal 行内图标风格） */
    icon: string;
    /** 触发已有命令（关闭弹窗后执行） */
    commandId?: string;
    /** 切换侧边栏视图（开/关，弹窗保持打开） */
    viewType?: string;
}

interface GuideCategory {
    title: string;
    items: GuideItem[];
}

/** 默认「常用 · 快捷入口」：常用命令 + 常用视图（key 规则见 itemKey） */
const DEFAULT_PINNED: string[] = [
    "cmd:quick-outline-search",
    "cmd:search-heading-duplicate",
    "cmd:open-duplicate-tasks",
    `view:${BOOKMARK_VIEW_TYPE}`,
    `view:${DUP_BROWSER_VIEW_TYPE}`,
];

/**
 * 「超级大纲：功能导航」引导弹窗（v2.0.60，重构自 v2.0.59）。
 *
 * 用途：把分散在 ribbon 与命令面板里的功能按分类陈列，方便快速找到/试用所有功能；
 * 同时承担「插件介绍 + 引导」角色。
 *
 * 本次重构参照「腾讯仓库变动插件」的 FunctionMenuModal 做了体验对齐：
 * - 居中卡片外壳、标题栏 + 介绍 + 搜索框；
 * - 每行带 lucide 图标、名称 + 说明，悬浮高亮；
 * - 顶部「常用 · 快捷入口」区，任意行右侧星标可固定/取消，跨会话持久化（settings.pinned）；
 * - 视图类显示「已开/已关」并可一键切换。
 *
 * 实现原则（低风险、零逻辑重复）：
 * - 命令类直接复用 `app.commands.executeCommandById(id)`，不重写任何业务逻辑；
 * - 视图类复用插件已有的 `activateXView()`，关则用 `detachLeavesOfType(type)`；
 * - 纯本地、无网络，符合隐私约束。
 */
export class GuideModal extends Modal {
    private plugin: HeadingDuplicatePlugin;
    private filterText = "";
    private listEl!: HTMLElement;
    private searchEl!: HTMLInputElement;

    constructor(app: App, plugin: HeadingDuplicatePlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("hd-guide-content");
        // ↑↓ 选择功能项（原先 30+ 项只能反复 Tab）
        enableListArrowNav(contentEl);
        contentEl.style.setProperty("padding", "0");

        // —— 居中卡片外壳 ——
        const shell = contentEl.createDiv({ cls: "hd-guide-shell" });

        // 标题栏：图标块 + 主标题/副标题 + 版本胶囊（借精美版的"图标块 + 渐变底"语言）
        const head = shell.createDiv({ cls: "hd-guide-head" });
        const headIcon = head.createSpan({ cls: "hd-guide-head-icon" });
        setIcon(headIcon, "compass");
        const headText = head.createDiv({ cls: "hd-guide-head-text" });
        headText.createEl("div", { text: "超级大纲：功能导航", cls: "hd-guide-title" });
        headText.createEl("div", {
            text: "全部功能入口，点行即用；星标固定到上方「常用」",
            cls: "hd-guide-subtitle",
        });
        const version = this.plugin.manifest.version ?? "";
        if (version) head.createEl("span", { text: `v${version}`, cls: "hd-guide-version" });

        // 介绍 + README
        const intro = shell.createDiv({ cls: "hd-guide-intro" });
        intro.createEl("p", {
            text: "本插件全部功能入口，按分类整理；点任意项即可直接使用，视图类可一键开/关。点行尾星标可固定到上方「常用」。",
            cls: "hd-guide-intro-text",
        });
        const readmeBtn = intro.createEl("button", {
            text: "查看插件 README",
            cls: "hd-guide-readme mod-cta",
        });
        readmeBtn.addEventListener("click", () => {
            void this.openReadme();
        });

        // 搜索框
        this.searchEl = shell.createEl("input", {
            cls: "hd-guide-search",
            type: "text",
            placeholder: "搜索功能（如：合并 / 收藏 / 字数 / 体检）…",
        }) as HTMLInputElement;
        this.searchEl.addEventListener("input", () => {
            this.filterText = this.searchEl.value.trim().toLowerCase();
            this.renderList();
        });

        // 列表主体
        this.listEl = shell.createDiv({ cls: "hd-guide-list" });
        this.renderList();
        // 打开即聚焦搜索框，方便直接键入筛选
        setTimeout(() => this.searchEl.focus(), 0);
    }

    onClose(): void {
        this.contentEl.empty();
    }

    /** 项的持久化 key：视图 `view:<type>`，命令 `cmd:<commandId>` */
    private itemKey(it: GuideItem): string {
        return it.viewType ? `view:${it.viewType}` : `cmd:${it.commandId}`;
    }

    /** 构建分类结构（命令 ID 与视图类型均来自真实代码） */
    private buildCategories(): GuideCategory[] {
        // 顺序策略（v2.0.60+）：视图与「没做成单独视图的模态窗口」放在最上，
        // 用户最近主要测这些，避免往下滑才能翻到；元信息类的「引导与自检」沉到底部。
        return [
            {
                title: "视图（侧边栏 / 新标签页）",
                items: [
                    {
                        // 2026-11-17：体检中心排第一 —— 总入口，其余视图是它的下钻层
                        // （用户实测反馈：放第 11 条"没找到"）
                        label: "体检中心",
                        desc: "四项指标（重复率 / 悬空锚点率 / 无效链接率 / 结构问题率）+ 待处理队列，存量与新增分开算；点指标筛队列、点条目跳原文",
                        icon: "activity",
                        viewType: HEALTH_CENTER_VIEW_TYPE,
                    },
                    {
                        label: "书籍大纲",
                        desc: "把文件夹收藏成一本书：按篇或连续总纲查看全部大纲，并记录上次读到哪",
                        icon: "folder-tree",
                        viewType: FOLDER_OUTLINE_VIEW_TYPE,
                    },
                    {
                        label: "大纲字数统计",
                        desc: "按层级统计每篇笔记的大纲字数",
                        icon: "hash",
                        viewType: WORD_COUNT_VIEW_TYPE,
                    },
                    {
                        label: "重复大纲浏览器",
                        desc: "交互式浏览全库重复/相似标题",
                        icon: "binary-tree",
                        viewType: DUP_BROWSER_VIEW_TYPE,
                    },
                    {
                        label: "最近 7 天任务视图",
                        desc: "时间线形式展示待处理重复任务",
                        icon: "calendar-days",
                        viewType: TASK_VIEW_TYPE,
                    },
                    {
                        label: "大纲收藏面板",
                        desc: "管理收藏的大纲（软锚点重定位）",
                        icon: "bookmarks",
                        viewType: BOOKMARK_VIEW_TYPE,
                    },
                    {
                        // 2026-12-10：两个体检只留一条导航 —— 它们是同一个视图的两个页签。
                        // 旧的两条并列入口会让人以为有两个视图、各扫一遍（用户实测反馈）。
                        label: "链接体检（标题 + 无意义）",
                        desc: "一个视图两个页签，各自独立计数；标题链接可一键重链接，无意义链接可批量修或忽略",
                        icon: "link-2",
                        viewType: LINK_CHECKUP_VIEW_TYPE,
                    },
                    {
                        // 2026-11-06 补漏：这个视图此前只出现在启动菜单，功能导航里根本没有，
                        // 用户从导航面板点不到。verify-nav 当时用并集判断，把它放过去了。
                        label: "作者汇总",
                        desc: "按作者分组聚合全库作品，核对同一位作者的写法是否分散",
                        icon: "users",
                        viewType: AUTHOR_VIEW_TYPE,
                    },
                    {
                        label: "短书籍",
                        desc: "一个大纲标题算一条书：按文档 / 收录日期分组、显示整节字数，不是书的条目可逐条忽略",
                        icon: "book-open",
                        viewType: BOOK_ENTRY_VIEW_TYPE,
                    },
                    {
                        label: "大纲看板（全库）",
                        desc: "全库质量总览：评分分布、各等级数量、领域分布、高分与待整榜单；可按 H1/H2/H3/H4+ 筛选",
                        icon: "layout-dashboard",
                        viewType: OUTLINE_BOARD_VIEW_TYPE,
                    },
                ],
            },
            {
                title: "模态页面 · 书库",
                items: [
                    {
                        label: "收藏/取消收藏当前文件夹为一本书",
                        desc: "把当前笔记所在文件夹收进书库，之后可从书库一键切过去",
                        icon: "folder-plus",
                        commandId: "toggle-folder-book",
                    },
                    {
                        label: "管理书库",
                        desc: "重命名 / 含子文件夹 / 移除（移除只取消收藏，不会删笔记）",
                        icon: "library",
                        commandId: "manage-folder-books",
                    },
                    {
                        label: "从备份恢复大纲收藏",
                        desc: "收藏核心数据丢失时，用仓库根的「大纲收藏备份.md」找回来",
                        icon: "bookmark-check",
                        commandId: "bookmark-restore-backup",
                    },
                ],
            },
            {
                title: "模态页面 · 检测与查重",
                items: [
                    {
                        label: "快速搜索大纲（全库即时）",
                        desc: "打开即输入，秒找全库大纲；两行显示等级与来源字数",
                        icon: "zap",
                        commandId: "quick-outline-search",
                    },
                    {
                        label: "编辑工具栏：收起 / 展开",
                        desc: "收起后工具条完全消失，再执行命令唤回（排序在设置页）",
                        icon: "panel-top",
                        commandId: "toggle-editor-toolbar",
                    },
                    {
                        label: "搜索大纲是否重复（手动查询）",
                        desc: "粘贴/输入标题即时查询库内重复",
                        icon: "search",
                        commandId: "search-heading-duplicate",
                    },
                    {
                        label: "检查当前文件重复标题",
                        desc: "仅扫描正在编辑的笔记",
                        icon: "file-search",
                        commandId: "check-current-file-duplicates",
                    },
                    {
                        label: "全库体检：扫描全部重复标题",
                        desc: "一次性统计全库重复/相似并出报告",
                        icon: "clipboard-check",
                        commandId: "scan-all-duplicates",
                    },
                    {
                        label: "忽略当前标题",
                        desc: "不再把光标所在标题标记为重复",
                        icon: "ban",
                        commandId: "ignore-heading-at-cursor",
                    },
                ],
            },
            {
                title: "模态页面 · 对比与合并",
                items: [
                    {
                        label: "对比大纲内容（Diff）",
                        desc: "并排查看两处标题的正文差异",
                        icon: "git-compare",
                        commandId: "compare-heading-content",
                    },
                    {
                        label: "合并重复大纲内容",
                        desc: "把重复标题的正文智能合并去重",
                        icon: "git-merge",
                        commandId: "merge-duplicate-headings",
                    },
                    {
                        label: "撤销上一次合并",
                        desc: "恢复到合并前的状态",
                        icon: "undo",
                        commandId: "undo-last-merge",
                    },
                    {
                        label: "撤销上一步操作",
                        desc: "撤销最近一次的忽略/合并/替换/收藏（快捷键 Mod+Shift+Z）",
                        icon: "undo-2",
                        commandId: "undo-last-action",
                    },
                    {
                        label: "全局合并去重预览",
                        desc: "全库完全重复标题的并集去重预览，可导出 Markdown",
                        icon: "layers",
                        commandId: "global-merge-preview",
                    },
                ],
            },
            {
                title: "模态页面 · 任务与报告",
                items: [
                    {
                        label: "打开重复标题待办清单",
                        desc: "逐条处理完全重复组",
                        icon: "list-checks",
                        commandId: "open-duplicate-tasks",
                    },
                    {
                        label: "生成重复大纲报告",
                        desc: "在弹窗内汇总全部重复组",
                        icon: "clipboard-list",
                        commandId: "show-all-duplicates",
                    },
                    {
                        label: "导出重复标题 Markdown 清单",
                        desc: "导出为 .md 便于归档/分享",
                        icon: "download",
                        commandId: "export-duplicate-report",
                    },
                    {
                        label: "导出 HTML 重复报告",
                        desc: "导出带样式的 HTML 报告",
                        icon: "file-code",
                        commandId: "export-html-report",
                    },
                ],
            },
            {
                title: "模态页面 · 大纲收藏",
                items: [
                    {
                        label: "收藏/取消收藏当前大纲",
                        desc: "把光标所在标题加入收藏",
                        icon: "star",
                        commandId: "toggle-heading-bookmark",
                    },
                    {
                        label: "打开大纲收藏面板",
                        desc: "查看与管理全部收藏",
                        icon: "bookmark",
                        commandId: "open-heading-bookmarks",
                    },
                    {
                        label: "插入阅读路标",
                        desc: "在光标下方插入「时间戳 + 一句话」，可在收藏面板的「阅读路标」页浏览",
                        icon: "map-pin",
                        commandId: "insert-reading-waypoint",
                    },
                    {
                        label: "大纲收藏体检",
                        desc: "重新定位失效/改名的收藏",
                        icon: "crosshair",
                        commandId: "bookmark-checkup",
                    },
                    {
                        label: "从 Obsidian 书签导入大纲收藏",
                        desc: "复用原生书签为大纲收藏",
                        icon: "import",
                        commandId: "bookmark-import-native",
                    },
                ],
            },
            {
                title: "模态页面 · 索引维护",
                items: [
                    {
                        label: "重建大纲索引",
                        desc: "索引异常或新增大量文件后手动重建",
                        icon: "refresh-cw",
                        commandId: "rebuild-heading-index",
                    },
                ],
            },
            {
                title: "模态页面 · 章节体检",
                items: [
                    {
                        label: "章节健康度体检",
                        desc: "空章节 / 层级跳级 / 嵌套过深 / 分节占比失衡",
                        icon: "stethoscope",
                        commandId: "check-outline-health",
                    },
                    {
                        label: "成书体检（一本书的跨篇大纲）",
                        desc: "篇序重号 / 缺号、跨篇同名章节、书名漂移；附可复制的书稿目录（只读）",
                        icon: "library",
                        commandId: "book-skeleton-check",
                    },
                    {
                        // 2026-12-10 补漏：这条命令一直只存在于命令面板，两个导航都没列，
                        // verify-nav ② 的红线就是它（自动派生也扫不到字面 id）。
                        label: "演化史（当前笔记）",
                        desc: "按备份 / 历史版本看一份笔记的大纲怎么长出来的：新增、改名、删除的章节逐版对照",
                        icon: "history",
                        commandId: "outline-evolution",
                    },
                ],
            },
            {
                title: "编辑操作 · 标题与目录",
                items: [
                    {
                        label: "标题规范化",
                        desc: "清理副本后缀 / 多余空白，并可联动修复指向旧标题的链接",
                        icon: "wand-sparkles",
                        commandId: "normalize-headings",
                    },
                    {
                        label: "规范化作者分隔符（：/空格 → |）",
                        desc: "统一「作者：标题」里的分隔符写法，便于按作者归类",
                        icon: "user-round",
                        commandId: "normalize-author-separators",
                    },
                    {
                        label: "显示/隐藏悬浮大纲",
                        desc: "贴在编辑器旁的浮动大纲，带进度环与重复/收藏/时间角标",
                        icon: "panel-right",
                        commandId: "toggle-floating-toc",
                    },
                    {
                        label: "给当前大纲打时间标记",
                        desc: "在标题下一行写入 %%ht:...%%，悬浮大纲里显示为时间徽标",
                        icon: "clock",
                        commandId: "tag-heading-time",
                    },
                    {
                        label: "清理当前文档残留的时间标记",
                        desc: "标题被删后留下的标记行会残留，一键扫描清理",
                        icon: "eraser",
                        commandId: "clean-time-tags",
                    },
                    {
                        label: "导出当前大纲章节为 Markdown",
                        desc: "把光标所在章节整节抽成新笔记或复制到剪贴板",
                        icon: "scissors",
                        commandId: "export-heading-section",
                    },
                    {
                        label: "插入/更新大纲目录（TOC）",
                        desc: "在笔记顶部生成可跳转的层级目录，改名后再执行一次即刷新",
                        icon: "list",
                        commandId: "insert-outline-toc",
                    },
                    {
                        label: "删除大纲目录（TOC）",
                        desc: "移除笔记顶部由本插件生成的目录块",
                        icon: "list-x",
                        commandId: "remove-outline-toc",
                    },
                    {
                        label: "文档内批量替换",
                        desc: "一键或逐个替换文档内文本，可排除保护 callout 等",
                        icon: "replace",
                        commandId: "replace-in-doc",
                    },
                    {
                        label: "跨文件批量替换",
                        desc: "多文件批量替换：先干跑统计、逐文件勾选、可整批撤销",
                        icon: "replace",
                        commandId: "replace-in-files",
                    },
                ],
            },
            {
                title: "模态页面 · 引导与自检",
                items: [
                    {
                        label: "重复检测自检",
                        desc: "诊断为什么没弹警告，检查索引/设置状态",
                        icon: "stethoscope",
                        commandId: "duplicate-self-check",
                    },
                    {
                        label: "显示当前文档提醒横幅",
                        desc: "在当前文件内显示重复标题/待处理任务",
                        icon: "scroll-text",
                        commandId: "show-doc-banner",
                    },
                    {
                        label: "查看错误与运行日志",
                        desc: "插件运行中的报错与警告（落盘在 error-log.json，重启不清空）",
                        icon: "terminal",
                        commandId: "open-error-log",
                    },
                    {
                        label: "查看使用频次",
                        desc: "近 4 周你点过哪些入口（决定哪些功能该砍 / 该收进「更多」）",
                        icon: "bar-chart",
                        commandId: "view-usage-log",
                    },
                ],
            },
        ];
    }

    private renderList(): void {
        const listEl = this.listEl;
        listEl.empty();
        const cats = this.buildCategories();
        // 自校验必须兜底：它读取运行时命令注册表，任何异常都不能弄崩整个导航列表
        try {
            this.renderSelfCheck(listEl);
        } catch (e) {
            console.warn("[HDD] GuideModal 自校验失败（已跳过，不影响列表）:", e);
        }

        const q = this.filterText;
        const pinned = this.plugin.settings.pinned ?? [];
        const pinnedSet = new Set(pinned);

        // —— 常用 · 快捷入口（置顶，来自 settings.pinned）——
        const pinnedItems = pinned
            .map((k) => this.resolvePinned(k, cats))
            .filter((it): it is GuideItem => !!it);
        if (pinnedItems.length) {
            const sec = listEl.createDiv({ cls: "hd-guide-cat hd-guide-pinned-cat" });
            const headerRow = sec.createDiv({ cls: "hd-guide-cat-title-row" });
            headerRow.createEl("div", { text: "常用 · 快捷入口", cls: "hd-guide-cat-title" });
            const reset = headerRow.createEl("button", { text: "重置", cls: "hd-guide-reset" });
            reset.title = "恢复默认常用项";
            reset.addEventListener("click", (e) => {
                e.stopPropagation();
                void this.resetPins();
            });
            const grid = sec.createDiv({ cls: "hd-guide-cat-items" });
            for (const it of pinnedItems) this.renderItem(grid, it, true);
        }

        // —— 两大分区：视图（侧边栏/新标签页） / 模态页面与工具 ——
        // 分区由「项是否含 viewType」自动判定（视图项都有 viewType，模态项都是 commandId），
        // 不需要在数据里冗余标注，也不会漏判。
        const zoneOf = (c: GuideCategory): "view" | "modal" =>
            c.items.some((it) => it.viewType) ? "view" : "modal";
        const zones: Array<{ key: "view" | "modal"; title: string }> = [
            { key: "view", title: "视图（侧边栏 / 新标签页）" },
            { key: "modal", title: "模态页面与工具" },
        ];
        let shown = 0;
        for (const zone of zones) {
            const zCats = cats
                .filter((c) => zoneOf(c) === zone.key)
                .map((c) => ({
                    cat: c,
                    items: c.items
                        .filter(
                            (it) =>
                                !q ||
                                it.label.toLowerCase().includes(q) ||
                                it.desc.toLowerCase().includes(q) ||
                                c.title.toLowerCase().includes(q)
                        )
                        .filter((it) => !pinnedSet.has(this.itemKey(it))),
                }))
                .filter((x) => x.items.length > 0);
            if (zCats.length === 0) continue;
            const zoneEl = listEl.createDiv({ cls: "hd-guide-zone" });
            // 区标题带计数：两区各多少项先给出来，省得用户滑到底才知道有多少
            const zoneHead = zoneEl.createDiv({ cls: "hd-guide-zone-head" });
            zoneHead.createSpan({ text: zone.title, cls: "hd-guide-zone-title" });
            const zoneCount = zCats.reduce((n, x) => n + x.items.length, 0);
            zoneHead.createSpan({ text: `${zoneCount} 项`, cls: "hd-guide-zone-count" });
            for (const { cat, items } of zCats) {
                shown += items.length;
                const sec = zoneEl.createDiv({ cls: "hd-guide-cat" });
                // 模态区子分类去掉冗余的「模态页面 · 」前缀（大区标题已说明）
                const catTitle =
                    zone.key === "modal" ? cat.title.replace(/^模态页面 · /, "") : cat.title;
                sec.createEl("div", { text: catTitle, cls: "hd-guide-cat-title" });
                const grid = sec.createDiv({ cls: "hd-guide-cat-items" });
                for (const it of items) {
                    this.renderItem(grid, it, false);
                }
            }
        }

        if (shown === 0 && pinnedItems.length === 0) {
            listEl.createEl("div", {
                text: "没有匹配的功能，换个关键词试试。",
                cls: "hd-guide-empty",
            });
        }
    }

    /** 从分类里按 key 找回置顶项（视图/命令都可能在导航里被改名，故按 key 反查） */
    private resolvePinned(key: string, cats: GuideCategory[]): GuideItem | null {
        for (const cat of cats) {
            for (const it of cat.items) {
                if (this.itemKey(it) === key) return it;
            }
        }
        return null;
    }

    private renderItem(parent: HTMLElement, it: GuideItem, pinned: boolean): void {
        const row = parent.createDiv({ cls: "hd-guide-item" });
        makeKeyboardActivatable(row, it.label);

        const ico = row.createSpan({ cls: "hd-guide-item-icon" });
        setIcon(ico, it.icon);

        const main = row.createDiv({ cls: "hd-guide-item-main" });
        main.createEl("div", { text: it.label, cls: "hd-guide-item-label" });
        if (it.desc) {
            main.createEl("div", { text: it.desc, cls: "hd-guide-item-desc" });
        }

        // 星标：任意行都可固定/取消固定到「常用」（点击不触发整行动作）
        const isPinned = (this.plugin.settings.pinned ?? []).includes(this.itemKey(it));
        const star = row.createEl("button", { cls: "hd-guide-star", type: "button" });
        // 说明：Lucide 没有 star-filled 这个名字，旧写法 setIcon 静默失败 → 钉选后星标直接消失。
        // 现在统一用 star，填充靠 .hd-guide-star-on svg { fill: currentColor } 实现。
        setIcon(star, "star");
        star.title = isPinned ? "取消固定到常用" : "固定到常用";
        star.classList.toggle("hd-guide-star-on", isPinned);
        star.addEventListener("click", (e) => {
            e.stopPropagation();
            void this.togglePin(this.itemKey(it));
        });

        if (it.viewType) {
            const open = this.app.workspace.getLeavesOfType(it.viewType).length > 0;
            row.createEl("span", {
                text: open ? "已开" : "已关",
                cls: `hd-guide-badge ${open ? "hd-guide-badge-on" : "hd-guide-badge-off"}`,
            });
            row.addEventListener("click", () => {
                // 2026-11-15 OD-01：打开后**关窗**，不再 toggle。
                // 旧写法（toggleViewWith）在"再点一次"时会把刚打开的视图 detach，
                // 而弹窗又一直盖着，用户只看到"点了没反应"，于是连点把视图关掉。
                // 「已开/已关」徽标仍作为状态显示，关闭视图请用标签页的 ×。
                void this.openView(it.viewType!);
                this.close();
            });
        } else if (it.commandId) {
            const go = row.createEl("span", { cls: "hd-guide-go" });
            setIcon(go, "corner-down-left");
            row.addEventListener("click", () => {
                this.executeCommand(it.commandId!);
            });
        }
    }

    private async togglePin(key: string): Promise<void> {
        const list = (this.plugin.settings.pinned ?? []).slice();
        const i = list.indexOf(key);
        if (i >= 0) list.splice(i, 1);
        else list.push(key);
        this.plugin.settings.pinned = list;
        await this.plugin.saveSettings();
        this.renderList();
    }

    private async resetPins(): Promise<void> {
        this.plugin.settings.pinned = DEFAULT_PINNED.slice();
        await this.plugin.saveSettings();
        this.renderList();
    }

    /**
     * 执行插件命令。Obsidian 命令注册表的 id 是「插件id:命令id」全 id，
     * 裸 id 可能查不到 → 优先全 id，回退裸 id，都没有则提示。
     */
    private executeCommand(rawId: string): void {
        const id = resolveCommandId(this.app, this.plugin.manifest.id, rawId);
        if (!id) {
            new Notice(`未找到命令：${rawId}`);
            return;
        }
        void (this.app as any).commands.executeCommandById(id);
        this.close();
    }

    private async openView(viewType: string): Promise<void> {
        // 2026-11-15 OD-02：走 main.activateViewByType 这一份唯一映射。
        // 旧 switch 缺 OUTLINE_BOARD_VIEW_TYPE → 功能导航里点「大纲看板」什么都不发生。
        const ok = await this.plugin.activateViewByType(viewType);
        if (!ok) new Notice(`这个视图暂时打不开：${viewType}`);
    }

    private async openReadme(): Promise<void> {
        const dir = this.plugin.manifest.dir;
        if (!dir) {
            new Notice("未找到插件目录，无法打开 README。");
            return;
        }
        // ⚠ 关键修复：manifest.dir 是【绝对路径】（如 D:\…\.obsidian\plugins\测试重复大纲），
        // 而 vault.getAbstractFileByPath 只认【库内相对路径】（如 .obsidian/plugins/测试重复大纲/README.md）。
        // 直接用绝对路径拼接会永远找不到 → 必须转成库内相对路径。
        const basePath = (this.app.vault.adapter as { basePath?: string }).basePath ?? "";
        let rel = dir.replace(/\\/g, "/");
        const base = basePath.replace(/\\/g, "/").replace(/\/+$/, "");
        if (base && rel.toLowerCase().startsWith(base.toLowerCase())) {
            rel = rel.slice(base.length).replace(/^\/+/, "");
        }
        const readmePath = `${rel}/README.md`.replace(/\/+/g, "/");
        const file = this.app.vault.getAbstractFileByPath(readmePath);
        if (file instanceof TFile) {
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(file);
            this.close();
        } else {
            new Notice(`未在插件目录找到 README.md（期望路径：${readmePath}）`);
        }
    }

    /**
     * 运行时自校验：把导航里写死的命令/视图，和插件【真实注册】的 commands/views 比对。
     * - referenced 里有但插件没注册的 → 死链（硬编码 id 已失效），红字标出；
     * - 插件已注册但导航没覆盖的 → 未来新增功能被漏，黄字标出。
     * 这样以后加命令/视图忘了同步导航，会立刻在弹窗里暴露，不会"漏视图和功能"或过期。
     */
    /** 取本插件真实注册的命令 id（统一走 utils 共享实现，避免两处逻辑漂移） */
    private getRegisteredCommandIds(): Set<string> {
        return getPluginCommandIds(this.app, this.plugin.manifest.id);
    }

    private renderSelfCheck(listEl: HTMLElement): void {
        const cats = this.buildCategories();
        const referencedCmd = new Set<string>();
        const referencedView = new Set<string>();
        for (const cat of cats) {
            for (const it of cat.items) {
                if (it.commandId) referencedCmd.add(it.commandId);
                if (it.viewType) referencedView.add(it.viewType);
            }
        }
        const actualCmd = this.getRegisteredCommandIds();
        // 导航元入口 / 由视图开关等价承载的命令，不算"遗漏"。
        // ⚠️ 与 launcher-menu 的排除集保持一致：open-folder-outline 等视图开关类命令
        // 在导航里是通过 viewType 承载的（不在 items 里用 commandId 列出），必须排除，
        // 否则自检会误报"已注册但未在导航列出"。
        const meta = new Set([
            "__guide__",
            "open-toolbox",
            "open-launcher-menu",
            "open-duplicate-browser",
            "open-task-board",
            "open-folder-outline",
            "check-link-health",
            "check-meaningless-links",
            // 与 launcher-menu 的排除集保持一致：作者汇总是视图开关类命令
            // （导航里由 viewType 承载），不排除会被误报成"已注册但未在导航列出"
            "open-author-summary",
            // 与 launcher-menu 的排除集保持一致：书籍条目是视图开关类命令
            // （导航里由 viewType 承载），不排除会被误报成"已注册但未在导航列出"
            "open-book-entries",
            // 2026-11-15：大纲看板同理（OD-02 同一处遗漏）
            "open-outline-board",
            // 2026-11-17：体检中心同理（视图已在「侧边栏视图」分区列出）
            "open-health-center",
        ]);

        const broken = [...referencedCmd].filter((id) => !actualCmd.has(id));
        const uncovered = [...actualCmd].filter((id) => !referencedCmd.has(id) && !meta.has(id));

        if (broken.length === 0 && uncovered.length === 0) return;

        const warn = listEl.createDiv({ cls: "hd-guide-selfcheck" });
        const warnRow = (cls: string, icon: string, text: string) => {
            const row = warn.createDiv({ cls: `hd-guide-selfcheck-row ${cls}` });
            const ic = row.createSpan({ cls: "hd-guide-selfcheck-icon" });
            setIcon(ic, icon);
            row.createSpan({ text, cls: "hd-guide-selfcheck-text" });
        };
        if (broken.length) {
            warnRow(
                "hd-guide-selfcheck-broken",
                "triangle-alert",
                `导航含失效命令（已不存在，需清理）：${broken.join("、")}`
            );
        }
        if (uncovered.length) {
            warnRow(
                "hd-guide-selfcheck-uncovered",
                "triangle-alert",
                `以下功能已注册但未在导航列出（需补充）：${uncovered.join("、")}`
            );
        }
    }
}
