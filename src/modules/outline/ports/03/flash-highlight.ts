/**
 * 临时高亮（配合「跳转后观察」）。
 *
 * 场景：字数视图搜索跳转、大纲跳转时，光把光标定位到目标行还不够——用户在长文档里
 * 很难一眼找到"刚跳到哪儿、对应哪段内容"。这里提供一个短促（默认 1.8s）的整行高亮，
 * 自动消退，方便观察，又不长期占屏。
 *
 * 实现：一个全局注册的 CodeMirror StateField（line 装饰），命中即把一段行加上 `.hdd-jump-flash`。
 * 复用 `registerEditorExtension` 注册一次，所有编辑器实例都能收到 `flashHighlight()` 派发的 effect。
 * 阅读视图走另一条路：直接给渲染后的 heading 元素加/去 `.hdd-flash`（正文命中行无稳定元素，跳过）。
 *
 * 与「收藏标记」的区别：收藏标记是持久、按软锚点定位的；这里是一次性、按行号、会自动消失。
 * 二者用不同的 class 与 field，互不干扰。
 */
import { StateField, StateEffect, RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { swallow } from './swallow'

/** 一次高亮持续时长（毫秒） */
export const FLASH_MS = 1800;

/** 携带整段 DecorationSet 的 effect（覆盖式：每次新高亮替换旧的） */
const setFlashDeco = StateEffect.define<DecorationSet>();

/**
 * 全局 StateField：值就是"当前高亮装饰"。
 * - 收到 setFlashDeco：替换为新装饰（或 Decoration.none 清除）；
 * - 否则随文档变更 map（用户在高亮期间编辑，装饰跟着行移动）。
 */
export const flashExtension = StateField.define<DecorationSet>({
    create() {
        return Decoration.none;
    },
    update(value, tr) {
        for (const e of tr.effects) {
            if (e.is(setFlashDeco)) return e.value;
        }
        return value.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
});

/** 当前高亮所在的编辑器与待清除的定时器（处理"连续跳转"：后者覆盖前者） */
let flashTimer: ReturnType<typeof setTimeout> | null = null;
let flashCm: EditorView | null = null;

/** 临时高亮编辑器中一段行（0-based，两端包含） */
export function flashHighlight(editor: any, fromLine0: number, toLine0: number, duration = FLASH_MS): void {
    const cm = editor?.cm as EditorView | undefined;
    if (!cm) return;
    const doc = cm.state.doc;
    if (doc.lines <= 0) return;
    const lo = Math.max(0, Math.min(fromLine0, doc.lines - 1));
    const hi = Math.max(lo, Math.min(toLine0, doc.lines - 1));
    if (hi < lo) return;

    let deco: DecorationSet;
    try {
        const b = new RangeSetBuilder<Decoration>();
        for (let i = lo; i <= hi; i++) {
            const ln = doc.line(i + 1); // doc.line 是 1-based
            b.add(ln.from, ln.from, Decoration.line({ class: "hdd-jump-flash" }));
        }
        deco = b.finish();
    } catch {
        return;
    }

    // 连续跳转：清掉上一个编辑器上的残留高亮（若有）
    if (flashTimer) {
        clearTimeout(flashTimer);
        flashTimer = null;
    }
    if (flashCm && flashCm !== cm) {
        try {
            flashCm.dispatch({ effects: setFlashDeco.of(Decoration.none) });
        } catch (e) {
          /* 旧编辑器可能已销毁，忽略 */
          swallow('flash-highlight:silent', e)
        }
    }
    flashCm = cm;
    cm.dispatch({ effects: setFlashDeco.of(deco) });

    flashTimer = setTimeout(() => {
        try {
            if (flashCm) flashCm.dispatch({ effects: setFlashDeco.of(Decoration.none) });
        } catch (e) {
          /* 编辑器已销毁，忽略 */
          swallow('flash-highlight:silent', e)
        }
        flashTimer = null;
        flashCm = null;
    }, duration);
}

/**
 * 阅读视图：临时高亮某个渲染后的 heading 元素（无过渡地出现，去类时靠 CSS transition 淡出）。
 * 返回是否成功加到了元素上（找不到/非 heading 跳转时返回 false，调用方无需处理）。
 */
export function flashReadViewHeading(el: HTMLElement | undefined, duration = FLASH_MS): boolean {
    if (!el) return false;
    el.classList.add("hdd-jump-flash");
    setTimeout(() => {
        el.classList.remove("hdd-jump-flash");
    }, duration);
    return true;
}
