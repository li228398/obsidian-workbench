// 移动端窄屏模拟（2026-12-23，豆包工作）
// 桌面端快速预览移动端形态：借用 Obsidian 的 emulateMobile（若存在）+ body.is-mobile/is-phone 兜底，
// 并把主工作区约束到 390px 手机宽度 + 底部 56px 工具栏占位。
// 仅用于验收排查，不写盘、不改业务数据；真实媒体查询仍需窄窗口或真机验证。

const SIM_CLASS = "wb-sim-mobile";
const BAR_CLASS = "wb-sim-mobile-bar";
const SIM_WIDTH = 390;

let active = false;
let emulatedByUs = false;

function body(): HTMLElement | null {
	return typeof document !== "undefined" ? document.body : null;
}

function ensureBar(): void {
	if (typeof document === "undefined") return;
	let bar = document.querySelector<HTMLElement>(`.${BAR_CLASS}`);
	if (!bar) {
		bar = document.createElement("div");
		bar.className = BAR_CLASS;
		bar.setAttribute("aria-hidden", "true");
		document.body.appendChild(bar);
	}
	bar.textContent = `模拟移动端 ${SIM_WIDTH}×844 · 底部工具栏占位`;
}

function removeBar(): void {
	document.querySelectorAll(`.${BAR_CLASS}`).forEach((n) => n.remove());
}

export function isMobileSimActive(): boolean {
	return active;
}

export function setMobileSim(on: boolean): void {
	if (active === on) return;
	active = on;
	const b = body();
	if (!b) return;
	if (on) {
		// Obsidian 桌面端内置移动端模拟（存在则调用；没有则只靠类名兜底）
		try {
			const app = (window as unknown as { app?: { emulateMobile?: (v: boolean) => void } }).app;
			if (app && typeof app.emulateMobile === "function") {
				app.emulateMobile(true);
				emulatedByUs = true;
			}
		} catch {
			emulatedByUs = false;
		}
		b.classList.add(SIM_CLASS, "is-mobile", "is-phone");
		ensureBar();
	} else {
		if (emulatedByUs) {
			try {
				const app = (window as unknown as { app?: { emulateMobile?: (v: boolean) => void } }).app;
				app?.emulateMobile?.(false);
			} catch {
				/* 忽略：退出模拟失败也不影响正式桌面形态 */
			}
			emulatedByUs = false;
		}
		b.classList.remove(SIM_CLASS, "is-mobile", "is-phone");
		removeBar();
	}
}

export function toggleMobileSim(): boolean {
	setMobileSim(!active);
	return active;
}

/** 插件卸载时清理，避免残留模拟类名。 */
export function disposeMobileSim(): void {
	if (active) setMobileSim(false);
}