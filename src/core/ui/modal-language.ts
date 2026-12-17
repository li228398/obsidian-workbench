// 模态外壳统一语言（P2-1 · 2026-12-17）
// 口径：所有插件模态外层统一挂 .wb-modal（+ data-wb-modal-size 宽度档），
// 标题栏 / 内容区 / 底栏动作行 / 圆角描边 / 移动端安全高度由 src/styles/modal-language.css 一处定义。
// P2-2（2026-12-17）：同一点顺手补齐弹层基础体验——dialog 语义（role/aria-modal/aria-labelledby）、
// 关闭后焦点归还（打开前聚焦的元素仍在文档中时还原），滚动锁交由 modal-language.css 的 overscroll 约束。
// 已有专属视觉的模态（wb-nav-modal 双栏导航等）可只挂类不设宽度档，避免覆盖其自有宽度。
import type { Modal } from "obsidian";

export type ModalSize = "sm" | "md" | "lg" | "xl";

export interface ModalLanguageOptions {
	/** 宽度档：sm 420 / md 560 / lg 780 / xl 960；不传则不锁定宽度（沿用模态自身宽度） */
	size?: ModalSize;
}

let titleSeq = 0;

/** 给模态外层挂统一标记；幂等，构造/onOpen 均可调用。 */
export function applyModalLanguage(modal: Modal, opts: ModalLanguageOptions = {}): void {
	const modalEl = (modal as unknown as { modalEl?: HTMLElement }).modalEl;
	if (!modalEl || typeof modalEl.addClass !== "function") return;
	modalEl.addClass("wb-modal");
	if (opts.size) modalEl.dataset.wbModalSize = opts.size;

	// P2-2 无障碍语义：dialog + 标题关联（只补缺，不覆盖调用方已设的值）
	if (!modalEl.getAttribute("role")) modalEl.setAttribute("role", "dialog");
	if (!modalEl.getAttribute("aria-modal")) modalEl.setAttribute("aria-modal", "true");
	const titleEl = (modal as unknown as { titleEl?: HTMLElement }).titleEl;
	if (titleEl && !modalEl.getAttribute("aria-labelledby")) {
		if (!titleEl.id) titleEl.id = `wb-modal-title-${++titleSeq}`;
		modalEl.setAttribute("aria-labelledby", titleEl.id);
	}

	// P2-2 焦点归还：只绑一次；关闭时把焦点还给打开前的元素（若其已脱离文档则放弃）
	if (modalEl.dataset.wbModalFocusBound === "1") return;
	modalEl.dataset.wbModalFocusBound = "1";
	const doc = modalEl.ownerDocument;
	const prev = doc?.activeElement instanceof HTMLElement ? doc.activeElement : null;
	const host = modal as unknown as { onClose?: () => void };
	const origClose = typeof host.onClose === "function" ? host.onClose.bind(modal) : null;
	host.onClose = function wbModalOnClose(this: unknown) {
		try {
			origClose?.call(this);
		} finally {
			if (prev && prev.isConnected && doc && doc.activeElement !== prev) {
				const cur = doc.activeElement;
				// 仅当焦点仍在模态内或落回 body 时才归还，别抢用户已经主动切走的焦点
				if (!cur || cur === doc.body || modalEl.contains(cur)) {
					try {
						prev.focus({ preventScroll: true });
					} catch {
						/* 老内核不支持 options 时忽略 */
					}
				}
			}
		}
	};
}