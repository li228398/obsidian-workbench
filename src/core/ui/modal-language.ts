// 模态外壳统一语言（P2-1 · 2026-12-17）
// 口径：所有插件模态外层统一挂 .wb-modal（+ data-wb-modal-size 宽度档），
// 标题栏 / 内容区 / 底栏动作行 / 圆角描边 / 移动端安全高度由 src/styles/modal-language.css 一处定义。
// 已有专属视觉的模态（wb-nav-modal 双栏导航等）可只挂类不设宽度档，避免覆盖其自有宽度。
import type { Modal } from "obsidian";

export type ModalSize = "sm" | "md" | "lg" | "xl";

export interface ModalLanguageOptions {
	/** 宽度档：sm 420 / md 560 / lg 780 / xl 960；不传则不锁定宽度（沿用模态自身宽度） */
	size?: ModalSize;
}

/** 给模态外层挂统一标记；幂等，构造/onOpen 均可调用。 */
export function applyModalLanguage(modal: Modal, opts: ModalLanguageOptions = {}): void {
	const modalEl = (modal as unknown as { modalEl?: HTMLElement }).modalEl;
	if (!modalEl || typeof modalEl.addClass !== "function") return;
	modalEl.addClass("wb-modal");
	if (opts.size) modalEl.dataset.wbModalSize = opts.size;
}