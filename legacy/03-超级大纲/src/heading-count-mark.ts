/**
 * 编辑器内「章节字数」的行内装饰（纯插件实现，**不依赖 Better Word Count**）。
 *
 * 形态：每个标题行末尾常驻一枚小签 `X / Y`（没有子章节时只显示 Y）；
 *       鼠标移到该行上时，再浮出「本节之后剩余字数」z（低存在感，不抢眼）。
 *
 * 为什么重写而不是继续给 BWC 打补丁：BWC 是社区插件，升级会**整包替换 main.js**，
 * 补丁每次都要重打，且依赖它的内部类名。本插件已经有全部所需零件
 * （countChineseChars / countEnglishWords、倒序单调栈求节结束行、注册编辑器扩展的先例），
 * 自己实现后彻底摆脱这个依赖。
 *
 * 性能与安全（热路径每次 docChanged 都会重建，必须克制）：
 *   1. 只算**当前文档**，且走纯函数 heading-count.ts（单次线性扫描 + 倒序单调栈，O(n)）；
 *   2. 只给**可视区**内的标题行挂装饰（view.visibleRanges），长文档不因"离屏标题"变慢；
 *   3. 文档超长（> MAX_DOC_CHARS）直接放弃，宁可没有数字也不让编辑器卡住；
 *   4. 全程 try/catch 兜底：装饰失败最多是"看不到数字"，绝不允许把编辑器搞崩。
 */
import { Extension, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { CountMode, SectionCount, computeSectionCounts, scanHeadings, sectionCountLabel } from "./heading-count";
import { swallow } from './swallow'

/** 超过这个字符数就不做行内统计（防止超大文档每次敲键都全量扫描） */
const MAX_DOC_CHARS = 400_000;

/** 换开关 / 换口径后，用它通知所有已打开的编辑器立刻重建（不必等用户敲下一个字） */
export const refreshHeadingCounts = StateEffect.define<null>();

/**
 * 求出标题行「# 之后、标题文字之前」的偏移量：`## 标题` → 3（`##` + 空格）。
 * 用于把等级徽标插到标题文字正前方，而不是 `#` 之前（否则视觉变成 `H1 # 标题`）。
 * 允许 `#` 与文字间没有空格（`#标题`）——此时只跳过 `#`。
 */
function headingPrefixLength(text: string): number {
    let p = 0;
    while (p < text.length && text[p] === "#") p++;
    if (p < text.length && text[p] === " ") p++;
    return p;
}

/**
 * 行首等级徽标 `H#`：独立 widget，插在「标题文字」**之前**。
 *
 * 2026-10-07 用户拍板：原先把 `H#` 与字数一起挂在行尾，视觉是「标题 H1 字数」；
 * 改成「H1 标题 字数」后，扫读时先看到「这是几级」，再看标题、最后看字数，顺序更合理。
 * 故拆成两个 widget：本类负责行首徽标，SectionCountWidget 只负责行尾字数。
 */
class HeadingLevelWidget extends WidgetType {
    constructor(
        private readonly level: number,
        /** 悬停档：静止透明，鼠标移到该标题行才浮现（主题自带徽章时不撞车） */
        private readonly hoverOnly = false
    ) {
        super();
    }

    eq(other: HeadingLevelWidget): boolean {
        // 层级与显示档都纳入比较：标题改级/改设置后旧徽标必须重建，否则残留 H2 或旧档位
        return other.level === this.level && other.hoverOnly === this.hoverOnly;
    }

    toDOM(_view: EditorView): HTMLElement {
        const lv = document.createElement("span");
        lv.className = "hdd-hc-lv hdd-hc-lv-start" + (this.hoverOnly ? " hdd-hc-lv-hover" : "");
        lv.textContent = `H${this.level}`;
        return lv;
    }
}

/** 行尾小签：`X / Y` +（可选的）`· z`（等级徽标已拆到行首，见 HeadingLevelWidget） */
class SectionCountWidget extends WidgetType {
    constructor(
        private readonly label: string,
        private readonly remaining: string | null
    ) {
        super();
    }

    eq(other: SectionCountWidget): boolean {
        return other.label === this.label && other.remaining === this.remaining;
    }

    toDOM(_view: EditorView): HTMLElement {
        const el = document.createElement("span");
        // 2026-11-24：类名从 hdd-hc 改为 hdd-wc —— 原类名与「体检中心」根容器 `.hdd-hc`
        // 撞名，体检中心那条 `display:flex; padding:10px 12px 40px` 会把行内小签撑成一个
        // 独占一行、上下带留白的块（用户看到的就是标题下面孤零零一行 1713 / 10330）。
        el.className = "hdd-wc";
        el.appendChild(document.createTextNode(this.label));
        if (this.remaining !== null) {
            const z = document.createElement("span");
            z.className = "hdd-hc-z";
            // 中间点 + 数字：悬停标题行才浮出（见 styles.css）
            z.textContent = `· ${this.remaining}`;
            el.appendChild(z);
        }
        return el;
    }

    // ignoreEvent 用默认实现（默认即"忽略小签内的一切事件"）：点击小签 = 点击标题行，光标落位正常。
}

export class HeadingCountMark {
    private plugin: any;
    /** 每次 refresh() 自增；视图的 update() 里比对，兜底保证新设置迟早生效 */
    private revision = 0;

    constructor(plugin: any) {
        this.plugin = plugin;
    }

    /** 设置变更后调用：通知所有已打开的编辑器重建装饰 */
    refresh(): void {
        this.revision++;
        try {
            const workspace = this.plugin?.app?.workspace;
            if (!workspace?.iterateAllLeaves) return;
            workspace.iterateAllLeaves((leaf: any) => {
                const cm = leaf?.view?.editor?.cm as EditorView | undefined;
                if (!cm) return;
                try {
                    cm.dispatch({ effects: refreshHeadingCounts.of(null) });
                } catch (e) {
                  /* 编辑器可能正在销毁，忽略 */
                  swallow('heading-count-mark:silent', e)
                }
            });
        } catch (e) {
          /* 遍历失败不影响主流程 */
          swallow('heading-count-mark:silent', e)
        }
    }

    createExtension(): Extension {
        const self = this;
        return ViewPlugin.fromClass(
            class {
                decorations: DecorationSet;
                private lastRev = -1;

                constructor(view: EditorView) {
                    this.lastRev = self.revision;
                    this.decorations = self.build(view);
                }

                update(update: ViewUpdate): void {
                    const byEffect = update.transactions.some((tr) =>
                        tr.effects.some((e) => e.is(refreshHeadingCounts))
                    );
                    // ⚠️ 2026-10-06 去掉 `update.focusChanged`：
                    //   焦点变化**不影响字数**，而构造函数已算过一次 —— 每点进/点出编辑器
                    //   就把整篇重算一遍是纯浪费（超长文档下能感觉到卡）。
                    //   真正需要重建的是：文档变了、视口变了（滚进新标题）、设置变了。
                    if (
                        update.docChanged ||
                        update.viewportChanged ||
                        byEffect ||
                        self.revision !== this.lastRev
                    ) {
                        this.lastRev = self.revision;
                        this.decorations = self.build(update.view);
                    }
                }
            },
            { decorations: (v) => v.decorations }
        );
    }

    private build(view: EditorView): DecorationSet {
        try {
            const settings = this.plugin?.settings;
            if (!settings?.headingCountEnabled) return Decoration.none;

            const doc = view.state.doc;
            if (doc.length > MAX_DOC_CHARS) return Decoration.none;

            const lines = doc.toString().split("\n");
            const headings = scanHeadings(lines);
            if (headings.length === 0) return Decoration.none;

            const mode: CountMode = settings.wordCountMode === "english" ? "english" : "chinese";
            const counts = computeSectionCounts(lines, headings, mode);
            const showRemaining = settings.headingCountShowRemaining !== false;
            // v2026.10.11：行首等级徽标显示档（缺省 hidden，与设置默认一致 —— 主题已显示等级时不重复）
            const raw = settings.headingCountLevelBadge;
            const levelBadge: "always" | "hover" | "hidden" =
                raw === "always" || raw === "hover" ? raw : "hidden";

            const byLine = new Map<number, SectionCount>();
            for (const c of counts) byLine.set(c.line, c);

            const builder = new RangeSetBuilder<Decoration>();
            let added = false;
            for (const { from, to } of view.visibleRanges) {
                let pos = from;
                while (pos <= to) {
                    const line = doc.lineAt(pos);
                    const c = byLine.get(line.number - 1);
                    if (c) {
                        // ① 行首：等级徽标，插在「# 」之后、标题文字之前（顺序：H1 标题 字数）
                        //    显示时机可配（always/hover/hidden）：主题（Ink 等）自带标题徽章时，
                        //    默认 hover 可避免两枚等级标记并排。
                        const prefixLen = headingPrefixLength(line.text);
                        if (levelBadge !== "hidden") {
                            builder.add(
                                line.from + prefixLen,
                                line.from + prefixLen,
                                Decoration.widget({
                                    widget: new HeadingLevelWidget(c.level, levelBadge === "hover"),
                                    side: -1,
                                })
                            );
                        }
                        // ② 行尾：字数小签
                        const label = sectionCountLabel(c.selfCount, c.totalCount);
                        const remaining =
                            showRemaining && c.remainingCount > 0 ? String(c.remainingCount) : null;
                        builder.add(
                            line.to,
                            line.to,
                            Decoration.widget({ widget: new SectionCountWidget(label, remaining), side: 1 })
                        );
                        added = true;
                    }
                    if (line.to >= to) break;
                    pos = line.to + 1;
                }
            }
            return added ? builder.finish() : Decoration.none;
        } catch {
            // 任何意外（含 RangeSetBuilder 顺序问题）都退化为"不显示"，绝不抛出到编辑器
            return Decoration.none;
        }
    }
}
