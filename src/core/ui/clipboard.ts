/**
 * 剪贴板统一入口（豆包工作 · 2026-12-22 P1）
 *
 * 背景：全仓 43 处 `navigator.clipboard.writeText(...)`。桌面端 Chromium 基本可用，
 * 但移动端 Obsidian WebView 里 clipboard API 常因非安全上下文 / 无手势链被拒绝，
 * 调用处直接 `.catch` 或 `await` 失败后「点了复制没反应」。
 * 这里统一做一层降级：优先 navigator.clipboard，失败或不可用时回退到
 * hidden textarea + document.execCommand("copy")（WebView 里普遍可用）。
 *
 * 语义：返回 Promise<void>；两条路都失败才 reject（调用方可照旧 catch 后提示「复制失败」）。
 */
export async function copyToClipboard(text: string): Promise<void> {
	const payload = text == null ? "" : String(text);
	const nav = typeof navigator !== "undefined" ? navigator : undefined;
	if (nav?.clipboard?.writeText) {
		try {
			await nav.clipboard.writeText(payload);
			return;
		} catch {
			/* 继续走 execCommand 兜底 */
		}
	}
	const doc = typeof document !== "undefined" ? document : undefined;
	if (!doc) throw new Error("当前环境不支持剪贴板");
	const ta = doc.createElement("textarea");
	ta.value = payload;
	ta.setAttribute("readonly", "");
	ta.style.position = "fixed";
	ta.style.top = "-9999px";
	ta.style.left = "-9999px";
	ta.style.opacity = "0";
	const active = doc.activeElement as HTMLElement | null;
	doc.body.appendChild(ta);
	let ok = false;
	try {
		ta.select();
		ta.setSelectionRange(0, ta.value.length);
		ok = doc.execCommand("copy");
	} catch {
		ok = false;
	} finally {
		ta.remove();
		// 把焦点还给原元素，避免移动端键盘被收起后无法复位
		try {
			active?.focus?.({ preventScroll: true } as FocusOptions);
		} catch {
			/* ignore */
		}
	}
	if (!ok) throw new Error("复制失败：当前环境不支持剪贴板");
}