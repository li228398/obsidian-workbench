/**
 * 编辑工具栏 · 运行时层（只挂 Markdown 笔记页）
 *
 * 明确边界：
 * - 只在 `view.getViewType() === "markdown"` 的笔记页注入；插件视图（含标签页）不挂。
 * - 不做视图切换：☰ 仍由 side-switcher.ts 只管插件视图，两者互不碰。
 * - 命令一律转发 `app.commands.executeCommandById(id)`，不重造格式算法。
 * - 收起是独立按钮 + 持久化状态；不做透明度隐藏（会留下点击热区），也不做滚动自动隐藏。
 */

import { App, FuzzySuggestModal, MarkdownView, Menu, Notice, setIcon, type FuzzyMatch } from "obsidian";
import {
    flattenToolbarCommands,
    nextToolbarVisibility,
    sanitizeToolbarCommands,
    type ToolbarCommand,
} from "./editor-toolbar-core";
import { swallow } from "./swallow";
import { logWarn } from "./error-log";

/** 把任意异常压成一行，写进自检 Notice / 错误日志 */
function briefOf(e: unknown): string {
    if (e instanceof Error) return e.message || e.name;
    if (typeof e === "string") return e;
    try {
        return JSON.stringify(e);
    } catch {
        return String(e);
    }
}

export interface EditorToolbarHost {
    app: App;
    settings: {
        editorToolbarEnabled: boolean;
        editorToolbarCollapsed: boolean;
        editorToolbarMobileVisible: boolean;
        editorToolbarShowProgress: boolean;
        editorToolbarCommands: ToolbarCommand[];
    };
    saveSettings(): Promise<void>;
}

export interface CommandInfo {
    id: string;
    name: string;
}

/**
 * 内部动作：这些 id 走编辑器 API 直调，不依赖命令注册表，因此永不灰显。
 * 起因：用户实测 editor:redo 被判"命令不存在"；Templates 核心插件也可能没开。
 * 参考 Editing Toolbar 的做法——撤销/重做直接调 editor.undo()/redo()、日期时间自己插。
 */
const INTERNAL_LABELS: Record<string, string> = {
    "editor:undo": "撤销",
    "editor:redo": "重做",
    "editing-toolbar:undo": "撤销",
    "editing-toolbar:redo": "重做",
    "templates:insert-current-date": "插入当前日期",
    "templates:insert-current-time": "插入当前时间",
};

const STRIP_MARK = "data-hd-editor-toolbar";

/** 添加命令用：原生模糊搜索，从全命令注册表挑（含其它插件的命令）。 */
export class ToolbarCommandPicker extends FuzzySuggestModal<CommandInfo> {
    constructor(app: App, private readonly onPick: (command: CommandInfo) => void) {
        super(app);
    }

    getItems(): CommandInfo[] {
        try {
            const registry = (this.app as unknown as { commands?: { commands?: Record<string, { name?: string }> } }).commands?.commands;
            if (!registry || typeof registry !== "object") return [];
            return Object.keys(registry).map((id) => ({
                id,
                name: String(registry[id]?.name ?? id),
            }));
        } catch (e) {
            swallow("toolbar:list-commands", e);
            return [];
        }
    }

    getItemText(item: CommandInfo): string {
        return `${item.name} ${item.id}`;
    }

    renderSuggestion(match: FuzzyMatch<CommandInfo>, el: HTMLElement): void {
        el.createDiv({ text: match.item.name });
        el.createDiv({ text: match.item.id, cls: "hdd-toolbar-picker-id" });
    }

    onChooseItem(item: CommandInfo): void {
        this.onPick(item);
    }
}

export class EditorToolbarManager {
    private strips = new Map<HTMLElement, HTMLElement>();
    private timer: ReturnType<typeof setTimeout> | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    /** 本次 refresh 中跳过的原因（自检 Notice 直接引用，不靠猜） */
    private issues: string[] = [];
    /** 未挂上的补试次数：只用来等「延迟加载的标签页」把 contentEl 建出来，有上限防死循环 */
    private retryCount = 0;
    private lastDiagAt = 0;
    /** 最近一次 refresh 的现场（自检 + 错误日志共用） */
    private lastStats = { enabled: false, api: 0, dom: 0, mounted: 0 };

    constructor(private readonly host: EditorToolbarHost) {}

    /** 布局/活动页变化时调用；60ms 合并，避免切换标签时反复重建。 */
    scheduleRefresh(): void {
        // 外部事件来了就重新给补试机会（用户切标签后视图才真正建出来）
        this.retryCount = 0;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.refresh();
        }, 60);
    }

    refresh(): void {
        const enabled = this.host.settings.editorToolbarEnabled;
        const seen = new Set<HTMLElement>();
        this.issues = [];
        let markdownLeaves = 0;
        let domLeaves = 0;
        if (enabled) {
            const leaves: any[] = [];
            try {
                this.host.app.workspace.iterateAllLeaves((leaf: any) => leaves.push(leaf));
            } catch (e) {
                this.issues.push(`枚举标签页失败：${briefOf(e)}`);
                swallow("toolbar:iterate-leaves", e);
            }
            for (const leaf of leaves) {
                try {
                    const type = String(leaf?.view?.getViewType?.() ?? "");
                    if (type !== "markdown") continue;
                    markdownLeaves += 1;
                    const view = leaf.view as MarkdownView;
                    // 2026-11-24：不再要求 contentEl 存在。旧实现 `if (!content || !container) continue`
                    // 在「标签页还在延迟加载（DeferredView，contentEl 尚未建出来）」时把挂载静默跳过，
                    // 用户唤回命令只能看到「有笔记页但工具条没挂上」。现在只要有 containerEl 就先挂上。
                    const container = view.containerEl as HTMLElement | undefined;
                    const content = view.contentEl as HTMLElement | undefined;
                    if (!container) {
                        this.issues.push("笔记页没有 containerEl");
                        continue;
                    }
                    seen.add(container);
                    this.attach(container, content ?? null, view);
                } catch (e) {
                    this.issues.push(`挂载异常：${briefOf(e)}`);
                    swallow("toolbar:attach-leaf", e);
                }
            }
            // ② DOM 真源路径（2026-11-24 第二轮）：完全不依赖 leaf / getViewType()。
            //    实测现象是「API 说 1 个笔记页，循环里却一个都没命中、日志也没有异常」，
            //    说明卡在类型判定或延迟实例化这类看不见的层。只要 DOM 里出现了 markdown 编辑区
            //    就照样挂；View 对象点击时再按 containerEl 反查，或退回当前活动笔记。
            domLeaves = this.sweepDom(seen);
        }
        for (const container of Array.from(this.strips.keys())) {
            if (!seen.has(container)) this.detach(container);
        }
        this.lastStats = { enabled, api: markdownLeaves, dom: domLeaves, mounted: this.strips.size };
        this.logDiagnostics();
        this.scheduleRetry(enabled, Math.max(markdownLeaves, domLeaves));
    }

    /** DOM 真源挂载：判定看容器里有没有 markdown 编辑区，返回候选数（自检显示用）。 */
    private sweepDom(seen: Set<HTMLElement>): number {
        let candidates = 0;
        try {
            const nodes = Array.from(document.querySelectorAll<HTMLElement>(".workspace-leaf-content"));
            for (const container of nodes) {
                // 只认最外层容器，避免嵌套重复计数
                if (container.parentElement?.closest(".workspace-leaf-content")) continue;
                // 本插件自己的视图不挂（视图工厂给 containerEl 加了 hd-owned-view / data-hd-view-type）
                if (container.classList.contains("hd-owned-view") || container.hasAttribute("data-hd-view-type")) continue;
                // 判定 markdown 笔记页：优先看 data-type，其次看 DOM 里有没有编辑/阅读区
                const isMarkdownish =
                    container.getAttribute("data-type") === "markdown" ||
                    !!container.querySelector(
                        ".markdown-source-view, .markdown-preview-view, .markdown-reading-view"
                    );
                if (!isMarkdownish) continue;
                candidates += 1;
                if (seen.has(container)) continue;
                seen.add(container);
                const content =
                    container.querySelector<HTMLElement>(":scope > .view-content") ??
                    container.querySelector<HTMLElement>(".view-content");
                try {
                    this.attach(container, content, this.viewFor(container));
                } catch (e) {
                    this.issues.push(`DOM 挂载异常：${briefOf(e)}`);
                    swallow("toolbar:attach-dom", e);
                }
            }
        } catch (e) {
            this.issues.push(`DOM 扫描失败：${briefOf(e)}`);
            swallow("toolbar:sweep-dom", e);
        }
        return candidates;
    }

    /** 按 containerEl 反查 View 对象；不做类型判断，只比节点身份。 */
    private viewFor(container: HTMLElement): MarkdownView | null {
        let found: MarkdownView | null = null;
        try {
            this.host.app.workspace.iterateAllLeaves((leaf: any) => {
                if (found) return;
                if (leaf?.view?.containerEl === container) found = leaf.view as MarkdownView;
            });
        } catch (e) {
            swallow("toolbar:view-for", e);
        }
        return found;
    }

    /** 点击时的兜底：用户正在看的那篇笔记一定就是目标。 */
    private activeMarkdown(): MarkdownView | null {
        try {
            return this.host.app.workspace.getActiveViewOfType(MarkdownView);
        } catch (e) {
            swallow("toolbar:active-view", e);
            return null;
        }
    }

    toggleCollapsed(): void {
        const s = this.host.settings;
        const { state, restored } = nextToolbarVisibility(
            {
                enabled: s.editorToolbarEnabled,
                collapsed: s.editorToolbarCollapsed,
                mobileVisible: s.editorToolbarMobileVisible,
            },
            this.isMobile()
        );
        s.editorToolbarEnabled = state.enabled;
        s.editorToolbarCollapsed = state.collapsed;
        s.editorToolbarMobileVisible = state.mobileVisible;
        void this.host.saveSettings().then(() => {
            this.refresh();
            const base = restored
                ? "编辑工具栏已重新开启并展开。"
                : s.editorToolbarCollapsed
                    ? "编辑工具栏已收起（再用同一命令唤回）。"
                    : "编辑工具栏已展开。";
            const detail = this.visibilityReport();
            const needsDetail = restored || !detail.startsWith("自检：已挂载且可见");
            new Notice(needsDetail ? `${base}\n${detail}` : base, needsDetail ? 6000 : 2000);
            if (restored) setTimeout(() => this.refresh(), 300);
        });
    }

    /** 唤回时顺便自检：把"看不到"的原因直接写进 Notice，不用再靠猜。 */
    private visibilityReport(): string {
        const s = this.host.settings;
        let markdownLeaves = 0;
        try {
            this.host.app.workspace.iterateAllLeaves((leaf: any) => {
                if (leaf?.view?.getViewType?.() === "markdown") markdownLeaves += 1;
            });
        } catch {
            return "自检：无法读取笔记页，请把这行反馈给我。";
        }
        const st = this.lastStats;
        const stats = `本轮：启用=${st.enabled ? "是" : "否"} API笔记页=${st.api} DOM候选=${st.dom} 挂载=${st.mounted}`;
        if (markdownLeaves === 0 && st.dom === 0) {
            return `自检：当前没有打开的 markdown 笔记页，先打开一篇笔记。（${stats}）`;
        }
        if (this.strips.size === 0) {
            const why = this.issues.length ? this.issues.slice(0, 3).join("；") : "没有异常记录";
            return `自检：有 ${markdownLeaves} 个笔记页但工具条没挂上（${why}｜${stats}），请把这行反馈给我。`;
        }
        const strip = Array.from(this.strips.values()).find((el) => el.isConnected);
        if (!strip) return `自检：工具条节点已失联（${this.issues[0] ?? "无异常记录"}），请把这行反馈给我。`;
        const display = getComputedStyle(strip).display;
        const height = Math.round(strip.getBoundingClientRect().height);
        if (display === "none" || height === 0) {
            return `自检：已挂载但不可见（display=${display} 高=${height}px enabled=${s.editorToolbarEnabled} collapsed=${s.editorToolbarCollapsed}）`;
        }
        return `自检：已挂载且可见（高=${height}px 按钮=${strip.querySelectorAll("button").length}颗）`;
    }

    destroyAll(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        for (const container of Array.from(this.strips.keys())) this.detach(container);
    }

    /**
     * 挂载点：**用 contentEl 的父节点**，而不是假定 contentEl 一定是 containerEl 的直接子节点。
     * 旧实现用 `container.insertBefore(strip, container.querySelector(".hd-doc-banner") ?? content)`，
     * 一旦 `.hd-doc-banner` 是孙节点（或 contentEl 挂在别的父节点下），insertBefore 直接抛 NotFoundError，
     * 被 catch 吞掉后表现就是「工具条静默不出现」。
     */
    private mountPoint(
        container: HTMLElement,
        content: HTMLElement | null
    ): { parent: HTMLElement; anchor: HTMLElement | null } {
        const parent = content?.parentElement ?? container;
        const kids: HTMLElement[] = [];
        for (const el of Array.from(parent.children)) {
            if (el instanceof HTMLElement) kids.push(el);
        }
        const pick = (cls: string): HTMLElement | null =>
            kids.find((el) => el.classList.contains(cls)) ?? null;
        // 兜底"第一个子节点"时要跳过 view-header，否则条带会跑到标签标题之上
        const firstBody = kids.find((el) => !el.classList.contains("view-header")) ?? null;
        const anchor =
            pick("hd-doc-banner") ??
            pick("view-content") ??
            (content && content.parentElement === parent ? content : firstBody);
        return { parent, anchor };
    }

    private attach(container: HTMLElement, content: HTMLElement | null, view: MarkdownView | null): void {
        let strip = this.strips.get(container);
        if (!strip || !strip.isConnected) {
            this.detach(container);
            strip = document.createElement("div");
            strip.className = "hdd-editor-toolbar";
            strip.setAttribute(STRIP_MARK, "1");
            const { parent, anchor } = this.mountPoint(container, content);
            try {
                // anchor 一定是 parent 的直接子节点（或 null = 追加），不会抛 NotFoundError
                parent.insertBefore(strip, anchor);
            } catch (e) {
                this.issues.push(`insertBefore 失败：${briefOf(e)}`);
                swallow("toolbar:insert", e);
                try {
                    parent.appendChild(strip);
                } catch (e2) {
                    this.issues.push(`追加节点失败：${briefOf(e2)}`);
                    swallow("toolbar:append", e2);
                }
            }
            if (!strip.parentElement) {
                this.issues.push("节点没能进入 DOM");
                return;
            }
            this.strips.set(container, strip);
        }
        this.render(strip, container, view);
    }

    /**
     * 挂载失败时把现场写进 error-log.json：用户不必抄 Notice，下次读日志就能定位。
     * 2026-11-24 第二轮：**只要没挂上就一定写**（上一版因「循环里 0 命中」提前 return，
     * 结果最需要现场的那次恰恰什么都没留下）。
     */
    private logDiagnostics(): void {
        const st = this.lastStats;
        if (!st.enabled || st.mounted > 0) return;
        const now = Date.now();
        if (now - this.lastDiagAt < 15_000) return;
        this.lastDiagAt = now;
        const lines: string[] = [
            `enabled=${st.enabled} API笔记页=${st.api} DOM候选=${st.dom} 挂载=${st.mounted} issues=${this.issues.join("；") || "无"}`,
        ];
        try {
            let idx = 0;
            this.host.app.workspace.iterateAllLeaves((leaf: any) => {
                idx += 1;
                const view = leaf?.view;
                const type = (() => {
                    try {
                        return String(view?.getViewType?.() ?? "?");
                    } catch {
                        return "抛错";
                    }
                })();
                const container = view?.containerEl as HTMLElement | undefined;
                const content = view?.contentEl as HTMLElement | undefined;
                const chain: string[] = [];
                let el: HTMLElement | null = container ?? null;
                while (el && chain.length < 4) {
                    const cls = typeof el.className === "string" ? el.className : "";
                    chain.push(cls ? `${el.tagName.toLowerCase()}.${cls.split(/\s+/)[0]}` : el.tagName.toLowerCase());
                    el = el.parentElement;
                }
                lines.push(
                    `#${idx} type=${type} contentEl=${content ? "有" : "无"} containerEl=${container ? "有" : "无"} ` +
                        `子节点=${container?.children.length ?? 0} 链=${chain.join(" < ")}`
                );
            });
        } catch (e) {
            lines.push(`枚举失败：${briefOf(e)}`);
            swallow("toolbar:diagnose", e);
        }
        try {
            const dom = document.querySelectorAll(".workspace-leaf-content").length;
            const md = document.querySelectorAll(".markdown-source-view, .markdown-preview-view").length;
            lines.push(`DOM: workspace-leaf-content=${dom} markdown编辑区=${md}`);
        } catch (e) {
            swallow("toolbar:diagnose-dom", e);
        }
        logWarn("编辑工具栏未挂载（诊断）", lines.join("\n").slice(0, 1500));
    }

    /** 标签页是延迟加载的：等它把编辑区建出来后补试几次，成功即停。 */
    private scheduleRetry(enabled: boolean, candidateCount: number): void {
        if (!enabled) {
            this.retryCount = 0;
            return;
        }
        if (candidateCount > 0 && this.strips.size >= candidateCount) {
            this.retryCount = 0;
            return;
        }
        if (this.retryCount >= 3) return;
        const delay = [200, 600, 1500][this.retryCount] ?? 1500;
        this.retryCount += 1;
        if (this.retryTimer !== null) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.refresh();
        }, delay);
    }

    private detach(container: HTMLElement): void {
        this.strips.get(container)?.remove();
        this.strips.delete(container);
    }

    private render(strip: HTMLElement, container: HTMLElement, view: MarkdownView | null): void {
        strip.empty();
        const s = this.host.settings;
        const collapsed = s.editorToolbarCollapsed || (this.isMobile() && !s.editorToolbarMobileVisible);
        // 收起 = 真隐藏：连条带按钮一起从布局里消失，不再占一行。
        // 唤回走命令「编辑工具栏：收起 / 展开」（命令面板可搜），不靠常驻小条。
        strip.classList.toggle("is-collapsed", collapsed);
        if (collapsed) return;

        for (const item of sanitizeToolbarCommands(s.editorToolbarCommands)) {
            strip.appendChild(this.makeButton(item, view));
        }
        strip.appendChild(this.makeOverflowButton(view));
        const collapse = strip.createEl("button", {
            cls: "hdd-editor-toolbar-fold",
        });
        setIcon(collapse, "chevron-down");
        collapse.setAttribute("aria-label", "收起编辑工具栏");
        collapse.title = "收起后工具条会完全消失；用命令『编辑工具栏：收起 / 展开』唤回";
        collapse.addEventListener("mousedown", (ev) => ev.preventDefault());
        collapse.addEventListener("click", () => this.toggleCollapsed());

        // 进度胶囊不再收编进工具条：那会造出两个百分比。改为让悬浮大纲整体下移，
        // 由 floating-toc-view.measureEditorToolbar() 量本条高度后写进 --ftoc-top。
    }

    /** App 类型不暴露 commands，统一走这层窄接口，避免散落 as any。 */
    private exec(id: string, view: MarkdownView | null): void {
        const internal = this.internalRun(id);
        if (internal) {
            // 点击那一刻用户正在看的笔记就是目标；退化到挂载时记的 view
            const target = this.activeMarkdown() ?? view;
            if (!target) {
                new Notice("请先打开一篇笔记", 2000);
                return;
            }
            internal(target);
            return;
        }
        try {
            const commands = (this.host.app as unknown as {
                commands?: { executeCommandById(id: string): void };
            }).commands;
            commands?.executeCommandById(id);
        } catch (e) {
            swallow("toolbar:execute-command", e);
        }
    }

    /** 内部动作实现：撤销/重做走编辑器历史；日期/时间按本地时区插入。 */
    private internalRun(id: string): ((view: MarkdownView) => void) | null {
        type Editable = {
            undo?: () => void;
            redo?: () => void;
            getCursor(): { line: number; ch: number };
            replaceRange(text: string, from: { line: number; ch: number }): void;
            setCursor(pos: { line: number; ch: number }): void;
        };
        const editorOf = (v: MarkdownView): Editable | null => (v.editor ? (v.editor as unknown as Editable) : null);
        switch (id) {
            case "editor:undo":
            case "editing-toolbar:undo":
                return (v) => editorOf(v)?.undo?.();
            case "editor:redo":
            case "editing-toolbar:redo":
                return (v) => editorOf(v)?.redo?.();
            case "templates:insert-current-date":
                return (v) => {
                    const d = new Date();
                    const p = (n: number): string => String(n).padStart(2, "0");
                    this.insertAtCursor(v, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
                };
            case "templates:insert-current-time":
                return (v) => {
                    const d = new Date();
                    const p = (n: number): string => String(n).padStart(2, "0");
                    this.insertAtCursor(v, `${p(d.getHours())}:${p(d.getMinutes())}`);
                };
            default:
                return null;
        }
    }

    private insertAtCursor(view: MarkdownView, text: string): void {
        const editor = view.editor;
        if (!editor) return;
        const cursor = editor.getCursor();
        editor.replaceRange(text, cursor);
        editor.setCursor({ line: cursor.line, ch: cursor.ch + text.length });
    }

    private commandOf(id: string): CommandInfo | null {
        const internal = INTERNAL_LABELS[id];
        if (internal) return { id, name: internal };
        try {
            const reg = (this.host.app as unknown as { commands?: { findCommand?: (id: string) => { name?: string } | null } }).commands;
            const found = reg?.findCommand?.(id);
            return found ? { id, name: String(found.name ?? id) } : null;
        } catch (e) {
            swallow("toolbar:find-command", e);
            return null;
        }
    }

    private makeButton(item: ToolbarCommand, view: MarkdownView | null): HTMLElement {
        // 合集（children）本身不是命令，id 只是稳定键；有子项就必须能点开菜单。
        const isGroup = !!item.children?.length;
        const info = isGroup ? { id: item.id, name: item.name ?? "合集" } : this.commandOf(item.id);
        const label = item.name ?? info?.name ?? item.id;
        const btn = document.createElement("button");
        btn.className = "hdd-editor-toolbar-btn";
        btn.title = isGroup ? `${label}（合集）` : info ? label : `命令不存在：${item.id}`;
        btn.setAttribute("aria-label", label);
        if (item.icon) setIcon(btn, item.icon);
        else btn.setText(label);

        const preview = this.modeOf(view) === "preview";
        const needsEditor = !!info && this.isEditorCommand(item.id);
        const disabled = !isGroup && (!info || (preview && needsEditor));
        if (disabled) {
            btn.classList.add("is-disabled");
            btn.title = !info ? `命令不存在：${item.id}` : "请先切到编辑模式";
        }

        btn.addEventListener("mousedown", (ev) => ev.preventDefault());

        if (item.children?.length) {
        const arrow = btn.createSpan({ cls: "hdd-editor-toolbar-caret" }); setIcon(arrow, "chevron-down");
            arrow.setAttribute("aria-hidden", "true");
            btn.addEventListener("click", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (disabled) return;
                const menu = new Menu();
                for (const child of item.children ?? []) {
                    const childInfo = this.commandOf(child.id);
                    if (!childInfo) continue;
                    menu.addItem((m) => {
                        m.setTitle(child.name ?? childInfo.name);
                        if (child.icon) m.setIcon(child.icon);
                        m.onClick(() => this.exec(child.id, view));
                    });
                }
                const rect = btn.getBoundingClientRect();
                menu.showAtPosition({ x: rect.left, y: rect.bottom + 2 });
            });
        } else {
            btn.addEventListener("click", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (disabled) return;
                this.exec(item.id, view);
            });
        }
        return btn;
    }

    /** editorCallback 类命令在预览模式不可用；按 id 前缀做保守判断，宁可灰显也不误执行。 */
    private isEditorCommand(id: string): boolean {
        return (
            id.startsWith("editor:") ||
            id.startsWith("templates:") ||
            id.startsWith("editing-toolbar:")
        );
    }

    /** 当前的编辑/预览模式：以"用户正在看的笔记"为准，退化到挂载时记下的 view。 */
    private modeOf(view: MarkdownView | null): string {
        const target = this.activeMarkdown() ?? view;
        return String(target?.getMode?.() ?? "");
    }

    private makeOverflowButton(view: MarkdownView | null): HTMLElement {
        const btn = document.createElement("button");
        btn.className = "hdd-editor-toolbar-btn hdd-editor-toolbar-more";
        setIcon(btn, "more-horizontal");
        btn.title = "更多命令";
        btn.setAttribute("aria-label", "更多编辑命令");
        btn.addEventListener("mousedown", (ev) => ev.preventDefault());
        btn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const menu = new Menu();
            const configured = new Set(flattenToolbarCommands(this.host.settings.editorToolbarCommands).map((c) => c.id));
            const mustHave = [
                { id: "editor:undo", name: "撤销" },
                { id: "editor:redo", name: "重做" },
                { id: "heading-duplicate-detector:undo-last-action", name: "撤销上一步大纲操作" },
                { id: "heading-duplicate-detector:quick-outline-search", name: "快速搜索大纲" },
            ];
            for (const cmd of mustHave) {
                if (configured.has(cmd.id) && !cmd.id.includes("undo-last-action")) continue;
                menu.addItem((m) => {
                    m.setTitle(cmd.name);
                    m.onClick(() => {
                        if (this.modeOf(view) === "preview" && cmd.id.startsWith("editor:")) {
                            new Notice("请先切到编辑模式", 3000);
                            return;
                        }
                        this.exec(cmd.id, view);
                    });
                });
            }
            menu.addSeparator();
            menu.addItem((m) => {
                m.setTitle("在设置中管理工具栏");
                m.onClick(() => {
                    try {
                        const setting = (this.host.app as unknown as {
                            setting?: { open(): void; openTabById(id: string): void };
                        }).setting;
                        setting?.open();
                        setting?.openTabById("heading-duplicate-detector");
                    } catch {
                        new Notice("请到 设置 → 超级大纲 → 编辑工具栏 中管理。", 5000);
                    }
                });
            });
            const rect = btn.getBoundingClientRect();
            menu.showAtPosition({ x: rect.left, y: rect.bottom + 2 });
        });
        return btn;
    }

    private isMobile(): boolean {
        try {
            return document.body.classList.contains("is-mobile");
        } catch (e) {
            swallow("toolbar:is-mobile", e);
            return false;
        }
    }
}
