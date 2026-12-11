/**
 * 标题改名后同步更新全库锚点链接（v2.0.76，P1「询问式」）。
 *
 * 要解决的问题：Obsidian 原生只会在**文件**改名时同步 `[[文件]]`，标题改了
 * `[[笔记#旧标题]]` 会全部失效，只能事后去「标题链接健康度」里手点修复。
 *
 * 为什么不能直接复用 `rewriteLinksToHeading` 的守卫：那个函数要求"旧标题在目标文件里
 * 仍唯一"，而 `metadataCache.changed` 是在**落盘之后**才触发的 —— 那一刻旧标题已经不存在，
 * 守卫 100% 失败。所以这里自己维护"每次落盘后的标题快照"，靠 diff 认出现场，
 * 再调用免守卫版本（按 anchor 精确匹配，不依赖旧标题还在）。
 *
 * 为什么要防抖、且只认「同一行 + 同层级 + 文字变了」：
 * 用户在标题行打字时文字是逐字符变化的（欧 → 欧盟 → 欧盟法…），逐次判定会把中间态
 * 当改名去改全库。两条防线：① 行号锚定（插入/删除整行不会被误判成改名）；
 * ② 停止输入 1.5s 后才询问。
 */
import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { isPluginGeneratedCache } from "./backup-md";
import { collectHeadingLinks, rewriteLinksToHeading } from "./link-health-scan";
import { detectHeadingRenames, isScoreOnlyRename } from "./heading-relink-detect";
import { resolveRelinkMode, type RelinkMode } from "./relink-mode";
import type { HeadingRename, HeadingSnapshotItem } from "./heading-relink-detect";

/** 判定稳定期：停止输入这么久之后才认定"改完了"（打字中间态不算） */
const RELINK_SETTLE_MS = 1500;

export interface RelinkHost {
    app: App;
    settings: { relinkOnHeadingRename?: RelinkMode; relinkAskOnHeadingRename?: boolean };
    saveSettings?: () => Promise<void>;
}

/**
 * 监听标题变化 → 询问是否同步更新全库 `[[笔记#旧标题]]`。
 * 只由 main.ts 实例化一份。
 */
export class HeadingRelinkWatcher {
    private snapshots = new Map<string, HeadingSnapshotItem[]>();
    private timers = new Map<string, number>();
    private pending = new Map<string, HeadingRename[]>();
    /** 正在弹窗的文件，避免连点/重复弹 */
    private asking = new Set<string>();

    constructor(private host: RelinkHost) {}

    /** 启动时按 metadataCache 给全库建一次快照，否则"开机后第一次改名"没有 before 可比 */
    primeAll(): void {
        for (const f of this.host.app.vault.getMarkdownFiles()) {
            const snap = this.readHeadings(f.path);
            if (snap) this.snapshots.set(f.path, snap);
        }
    }

    /** 由 metadataCache "changed" 驱动 */
    onChanged(path: string): void {
        const after = this.readHeadings(path);
        if (!after) return;
        const before = this.snapshots.get(path);
        this.snapshots.set(path, after);
        if (!before) return; // 首次见到这个文件，只能作为下次的基准
        if (resolveRelinkMode(this.host.settings) === "off") return;

        // 评分标记（★N）不是语义改名：过滤掉，否则每打一次分就弹「是否更新链接」，
        // 真点更新后链接文字还会跟着分数反复变，等于给链接加了第二份副本。
        const renames = detectHeadingRenames(path, before, after).filter(
            (r) => !isScoreOnlyRename(r)
        );
        if (renames.length === 0) return;

        // 同一文件连续多轮变化时合并：行号相同就只更新"新标题"，保留最早的旧标题
        const merged = this.pending.get(path) ?? [];
        for (const r of renames) {
            const dup = merged.find((m) => m.line === r.line);
            if (dup) dup.newTitle = r.newTitle;
            else merged.push(r);
        }
        this.pending.set(path, merged);
        this.schedule(path);
    }

    /** 文件被删除/改名时清掉快照，避免拿过期基准误判 */
    forget(path: string): void {
        this.snapshots.delete(path);
        const t = this.timers.get(path);
        if (t) window.clearTimeout(t);
        this.timers.delete(path);
        this.pending.delete(path);
    }

    private schedule(path: string): void {
        const old = this.timers.get(path);
        if (old) window.clearTimeout(old);
        const timer = window.setTimeout(() => {
            this.timers.delete(path);
            void this.flush(path);
        }, RELINK_SETTLE_MS);
        this.timers.set(path, timer);
    }

    private async flush(path: string): Promise<void> {
        const renames = this.pending.get(path);
        this.pending.delete(path);
        if (!renames?.length || this.asking.has(path)) return;

        // 先只统计引用数，0 处就静默跳过（不打扰）
        const items: Array<{ rename: HeadingRename; count: number }> = [];
        let total = 0;
        for (const r of renames) {
            const n = collectHeadingLinks(this.host.app, path, r.oldTitle, r.newTitle).length;
            if (n > 0) {
                items.push({ rename: r, count: n });
                total += n;
            }
        }
        if (items.length === 0) return;

        // 三档里的「自动改」：不弹窗，直接改；结果只留一行 Notice（2026-12-07）
        if (resolveRelinkMode(this.host.settings) === "auto") {
            void this.apply(path, items.map((i) => i.rename));
            return;
        }

        this.asking.add(path);
        new RelinkAskModal(this.host.app, items, total, {
            apply: () => {
                this.asking.delete(path);
                void this.apply(path, items.map((i) => i.rename));
            },
            auto: () => {
                this.asking.delete(path);
                void this.rememberAuto();
            },
        }).open();
    }

    private async apply(path: string, renames: HeadingRename[]): Promise<void> {
        let files = 0;
        let count = 0;
        for (const r of renames) {
            const res = await rewriteLinksToHeading(
                this.host.app,
                path,
                r.oldTitle,
                r.newTitle,
                { skipUniqueGuard: true }
            );
            files += res.files;
            count += res.count;
        }
        new Notice(
            count > 0
                ? `已更新 ${count} 处标题链接（涉及 ${files} 个文件）`
                : "没有需要更新的标题链接"
        );
    }

    /**
     * 「以后自动改」：切到 auto 档（不再弹窗，直接改）。
     * 以前这里是"以后都不问"→ 置 false → 监听整个停摆，用户以为会自动改、其实从此不管了。
     */
    private async rememberAuto(): Promise<void> {
        this.host.settings.relinkOnHeadingRename = "auto";
        await this.host.saveSettings?.();
        new Notice("以后标题改名会直接更新链接，不再弹窗（设置里可改回询问或关闭）");
    }

    private readHeadings(path: string): HeadingSnapshotItem[] | null {
        const f = this.host.app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) return null;
        const cache = this.host.app.metadataCache.getFileCache(f);
        if (isPluginGeneratedCache(cache)) return null; // 收藏备份快照不参与
        return (cache?.headings ?? []).map((h) => ({
            line: h.position.start.line,
            level: h.level,
            heading: h.heading ?? "",
        }));
    }
}

/** 三按钮询问框：更新 / 这次不改 / 以后自动改（不弹窗） */
class RelinkAskModal extends Modal {
    constructor(
        app: App,
        private items: Array<{ rename: HeadingRename; count: number }>,
        private total: number,
        private cb: { apply: () => void; auto: () => void }
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl, titleEl } = this;
        this.modalEl.addClass("hd-modal-root");
        titleEl.setText("标题已改名");
        contentEl.createEl("p", {
            text: `检测到 ${this.items.length} 个标题改名，全库还有 ${this.total} 处链接指向旧标题：`,
        });
        const list = contentEl.createEl("ul", { cls: "hd-relink-list" });
        for (const { rename, count } of this.items.slice(0, 5)) {
            const li = list.createEl("li");
            li.createSpan({ text: `『${rename.oldTitle}』→『${rename.newTitle}』` });
            li.createSpan({ text: ` · ${count} 处`, cls: "hd-relink-count" });
        }
        if (this.items.length > 5) {
            contentEl.createEl("p", {
                text: `…另有 ${this.items.length - 5} 个标题`,
                cls: "hd-relink-more",
            });
        }
        contentEl.createEl("p", {
            text: "只改链接里的标题文字，路径与显示别名不受影响。",
            cls: "hd-relink-hint",
        });

        new Setting(contentEl)
            .addButton((b) => {
                b.setButtonText(`更新 ${this.total} 处`);
                b.buttonEl.addClass("mod-cta");
                b.onClick(() => {
                    this.close();
                    this.cb.apply();
                });
            })
            .addButton((b) => {
                b.setButtonText("这次不改");
                b.onClick(() => this.close());
            })
            .addButton((b) => {
                b.setButtonText("以后自动改");
                b.buttonEl.setAttribute("aria-label", "以后标题改名直接改掉全库锚点，不再弹窗（可在设置里改回询问或关闭）");
                b.buttonEl.setAttribute("title", "以后标题改名直接改掉全库锚点，不再弹窗（可在设置里改回询问或关闭）");
                b.onClick(() => {
                    this.close();
                    this.cb.auto();
                });
            });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
