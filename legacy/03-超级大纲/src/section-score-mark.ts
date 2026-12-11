/**
 * 编辑器内「章节评分」档位徽标（02 章节评分机制 §八 MVP）。
 *
 * 只算当前文档、只给档位、只给可视区挂装饰；不写正文、不扫全库、不做面板。
 * 复用 refreshHeadingCounts：saveSettings() 里 headingCountMark.refresh() 派发一次，
 * 字数徽标与本徽标同时重建，无需新增监听器或第二个右键监听。
 */
import { editorInfoField } from "obsidian";
import { Extension, RangeSetBuilder } from "@codemirror/state";
import {
    Decoration,
    DecorationSet,
    EditorView,
    ViewPlugin,
    ViewUpdate,
    WidgetType,
} from "@codemirror/view";
import { computeSectionCounts, scanHeadings } from "./heading-count";
import { refreshHeadingCounts } from "./heading-count-mark";
import {
    normalizeSectionTitle,
    scoreSections,
    sectionKey,
    sectionTitleNthMap,
    type SectionGrade,
} from "./section-score";

const MAX_DOC_CHARS = 400_000;

class SectionGradeWidget extends WidgetType {
    constructor(
        private readonly grade: SectionGrade,
        private readonly irrelevant: boolean,
        private readonly hoverOnly: boolean
    ) {
        super();
    }

    eq(other: SectionGradeWidget): boolean {
        return (
            other.grade.tier === this.grade.tier &&
            other.grade.reasons.join("|") === this.grade.reasons.join("|") &&
            other.irrelevant === this.irrelevant &&
            other.hoverOnly === this.hoverOnly
        );
    }

    toDOM(_view: EditorView): HTMLElement {
        const el = document.createElement("span");
        const tone = this.irrelevant
            ? "off"
            : this.grade.tier === "优"
              ? "good"
              : this.grade.tier === "待整"
                ? "low"
                : "ok";
        el.className =
            `hdd-sec-grade hdd-sec-grade--${tone}` +
            (this.hoverOnly ? " hdd-sec-grade--hover" : "");
        el.textContent = this.irrelevant ? "不相关" : this.grade.tier;
        el.title = this.irrelevant
            ? "已标为不相关，不计入章节评分。右键可取消。"
            : `章节评分 · ${this.grade.tier}\n${this.grade.reasons.join("\n")}\n（只算当前文档，固定阈值，不排名）`;
        return el;
    }
}

export class SectionScoreMark {
    constructor(private readonly plugin: any) {}

    createExtension(): Extension {
        const self = this;
        return ViewPlugin.fromClass(
            class {
                decorations: DecorationSet;

                constructor(view: EditorView) {
                    this.decorations = self.build(view);
                }

                update(update: ViewUpdate): void {
                    const byEffect = update.transactions.some((tr) =>
                        tr.effects.some((e) => e.is(refreshHeadingCounts))
                    );
                    if (update.docChanged || update.viewportChanged || byEffect) {
                        this.decorations = self.build(update.view);
                    }
                }
            },
            { decorations: (v) => v.decorations }
        );
    }

    private build(view: EditorView): DecorationSet {
        try {
            // 默认不在编辑器内显示（装饰已较多）；面板才是主入口
            if (this.plugin?.settings?.sectionScoreInline !== true) return Decoration.none;
            const doc = view.state.doc;
            if (doc.length > MAX_DOC_CHARS) return Decoration.none;
            const lines = doc.toString().split("\n");
            const headings = scanHeadings(lines);
            if (headings.length === 0) return Decoration.none;

            const mode =
                this.plugin?.settings?.wordCountMode === "english" ? "english" : "chinese";
            const counts = computeSectionCounts(lines, headings, mode);
            const grades = scoreSections(lines, headings, counts);
            const nthMap = sectionTitleNthMap(lines, headings);
            // 与字数徽标同源：取当前活动笔记路径。多 leaf 并排时以活动 leaf 为准，
            // 右键入口用的也是同一个活动文件，二者一致。
            // ⚠️ 不能用 getActiveFile()：分屏时非活动编辑器的装饰会拿到「另一个」文件的路径，
            // 「不相关」标记会串到别的文档。editorInfoField 绑定当前编辑器自己的文件。
            const info = view.state.field(editorInfoField, false) as
                | { file?: { path?: string } | null }
                | undefined;
            const filePath = info?.file?.path ?? "";
            const store = this.plugin?.sectionIrrelevant;


            const builder = new RangeSetBuilder<Decoration>();
            let added = false;
            for (const { from, to } of view.visibleRanges) {
                let pos = from;
                while (pos <= to) {
                    const line = doc.lineAt(pos);
                    const zeroBased = line.number - 1;
                    const g = grades.get(zeroBased);
                    if (g) {
                        const key = sectionKey(
                            filePath,
                            lines[zeroBased] ?? "",
                            nthMap.get(zeroBased) ?? 1
                        );
                        // 同一 line.to 已有一个字数 widget（side:1）；同 from 同 startSide
                        // 追加不违反 RangeSetBuilder 的排序要求，渲染顺序即添加顺序。
                        builder.add(
                            line.to,
                            line.to,
                            Decoration.widget({
                                widget: new SectionGradeWidget(g, !!store?.has(key), false),
                                side: 1,
                            })
                        );
                        added = true;
                    }
                    if (line.to >= to) break;
                    pos = line.to + 1;
                }
            }
            return added ? builder.finish() : Decoration.none;
        } catch {
            // 装饰失败最多是看不到档位，绝不允许把编辑器搞崩
            return Decoration.none;
        }
    }
}
