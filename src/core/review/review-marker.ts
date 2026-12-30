// 验收标记工具（2026-12-23，豆包工作）
//
// 人工验收时，直接在界面上点选有问题的元素 → 写一句备注 → 生成编号标记；
// 面板可列出全部标记、定位、删除，并一键复制 Markdown 报告。
// 不改业务数据、不依赖截图；标记存在 localStorage，刷新后仍可继续。

import { Notice } from "obsidian";
import { getRuntimeLog, type LogEntry } from "../log/runtime-log.ts";
import { formatSingleReviewMark } from "./review-mark-format.ts";

interface ReviewMark {
	id: string;
	selector: string;
	label: string;
	view: string;
	note: string;
	ts: number;
}

const STORE_KEY = "wb-review-marks-v1";

interface InteractionRecord {
	ts: number;
	kind: "点击" | "按键";
	desc: string;
}

const interactions: InteractionRecord[] = [];
const MAX_INTERACTIONS = 40;

function clock(ts: number): string {
	try {
		return new Date(ts).toLocaleTimeString("zh-CN", { hour12: false });
	} catch {
		return String(ts);
	}
}

function describeActionEl(el: HTMLElement): string {
	if (el.closest(".wb-review-ui")) return "验收标记面板";
	const label = (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 36);
	const cls = Array.from(el.classList).slice(0, 2).join(".");
	const base = `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}`;
	return label ? `${base}「${label}」` : base;
}

function pushInteraction(kind: InteractionRecord["kind"], desc: string): void {
	interactions.push({ ts: Date.now(), kind, desc });
	if (interactions.length > MAX_INTERACTIONS) interactions.shift();
}

function traceClick(ev: MouseEvent): void {
	const el = ev.target as HTMLElement | null;
	if (!el) return;
	pushInteraction("点击", describeActionEl(el));
}

function traceKey(ev: KeyboardEvent): void {
	const mod = ev.ctrlKey || ev.metaKey || ev.altKey;
	if (!mod && !["Enter", "Escape", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(ev.key)) return;
	const key = ev.key === " " ? "Space" : ev.key;
	const combo = `${ev.ctrlKey ? "Ctrl+" : ""}${ev.metaKey ? "Meta+" : ""}${ev.altKey ? "Alt+" : ""}${ev.shiftKey ? "Shift+" : ""}${key}`;
	const target = ev.target as HTMLElement | null;
	pushInteraction("按键", `${combo} @ ${target ? describeActionEl(target) : "未知"}`);
}

// 仅记录轻量交互轨迹（不拦截、不改行为），面板复制报告时带出复现路径。
// 2026-12-30 审查修复：原先在模块顶层无条件挂 document 捕获监听 —— 诊断工具常年不用也吃全应用点击，
// 且插件重载从不摘除（每重载一轮多一对监听、轨迹重复记）。改为仅在验收面板开启期间 bind()/unbind() 配对。


function runtimeIssues(limit = 12): LogEntry[] {
	try {
		const all = getRuntimeLog()?.getAll() ?? [];
		return all.filter((e) => e.level !== "info").slice(0, limit);
	} catch {
		return [];
	}
}

function interactionsBefore(ts: number, limit = 6): InteractionRecord[] {
	return interactions.filter((x) => x.ts <= ts + 50).slice(-limit);
}

let active = false;
let marks: ReviewMark[] = [];
let layer: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let hoverEl: HTMLElement | null = null;
let pop: HTMLElement | null = null;
let raf = 0;

function load(): ReviewMark[] {
	try {
		const raw = localStorage.getItem(STORE_KEY);
		const arr = raw ? JSON.parse(raw) : [];
		return Array.isArray(arr) ? arr : [];
	} catch {
		return [];
	}
}

function save(): void {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(marks));
	} catch {
		/* 存储不可用就只保留本次会话 */
	}
}

function cssEscape(s: string): string {
	const w = window as unknown as { CSS?: { escape?: (v: string) => string } };
	return w.CSS?.escape ? w.CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

/** 为元素生成一个尽量稳定、可定位的选择器（优先带 data-wb-view 的视图根）。 */
function selectorOf(el: HTMLElement): string {
	const parts: string[] = [];
	let cur: HTMLElement | null = el;
	let depth = 0;
	while (cur && cur !== document.body && depth < 6) {
		if (cur.dataset?.wbView) {
			parts.unshift(`[data-wb-view="${cssEscape(cur.dataset.wbView)}"]`);
			break;
		}
		let part = cur.tagName.toLowerCase();
		const cls = Array.from(cur.classList).filter((c) => !c.startsWith("wb-review")).slice(0, 2);
		if (cls.length) part += "." + cls.map(cssEscape).join(".");
		const parent: HTMLElement | null = cur.parentElement;
		if (parent) {
			const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
			if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
		}
		parts.unshift(part);
		cur = parent;
		depth++;
	}
	return parts.join(" > ");
}

function resolveMark(sel: string): HTMLElement | null {
	try {
		return document.querySelector<HTMLElement>(sel);
	} catch {
		return null;
	}
}

function labelOf(el: HTMLElement): string {
	const txt = (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "")
		.replace(/\s+/g, " ")
		.trim();
	return txt.length > 56 ? txt.slice(0, 56) + "…" : txt || el.tagName.toLowerCase();
}

function ensureUi(): void {
	if (!layer) {
		layer = document.body.createDiv({ cls: "wb-review-layer wb-review-ui" });
	}
	if (!panel) {
		panel = document.body.createDiv({ cls: "wb-review-panel wb-review-ui" });
	}
}

function clearHover(): void {
	hoverEl?.classList.remove("wb-review-hover");
	hoverEl = null;
}

function placePins(): void {
	if (!layer) return;
	const pins = Array.from(layer.querySelectorAll<HTMLElement>(".wb-review-pin"));
	for (const pin of pins) {
		const sel = pin.dataset.sel ?? "";
		const el = resolveMark(sel);
		if (!el) {
			pin.hidden = true;
			continue;
		}
		const r = el.getBoundingClientRect();
		const visible = r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
		pin.hidden = !visible;
		if (visible) {
			pin.style.left = `${Math.max(4, Math.min(window.innerWidth - 26, r.left - 8))}px`;
			pin.style.top = `${Math.max(4, r.top - 8)}px`;
		}
	}
}

function renderLayer(): void {
	if (!layer) return;
	layer.empty();
	marks.forEach((m, i) => {
		const pin = layer!.createDiv({ cls: "wb-review-pin", text: String(i + 1) });
		pin.dataset.sel = m.selector;
		pin.title = m.note ? `${m.note}\n（点击定位）` : "点击定位";
		pin.addEventListener("click", (ev) => {
			ev.stopPropagation();
			focusMark(m);
		});
	});
	placePins();
}

function focusMark(m: ReviewMark): void {
	const el = resolveMark(m.selector);
	if (!el) {
		new Notice("原元素已不在当前页面（可能切换了视图或重渲染）");
		return;
	}
	el.scrollIntoView({ behavior: "smooth", block: "center" });
	el.classList.add("wb-review-flash");
	setTimeout(() => el.classList.remove("wb-review-flash"), 1200);
}

function renderPanel(): void {
	if (!panel) return;
	panel.empty();
	const head = panel.createDiv({ cls: "wb-review-head" });
	const errCount = runtimeIssues(50).filter((e) => e.level === "error").length;
	head.createSpan({
		cls: "wb-review-title",
		text: `验收标记 · ${marks.length} 条${errCount ? ` · 错误 ${errCount}` : ""}`,
	});
	const acts = head.createDiv({ cls: "wb-review-head-acts" });
	const exportBtn = acts.createEl("button", { cls: "wb-review-btn", text: "全部（含现场）" });
	exportBtn.type = "button";
	exportBtn.setAttribute("aria-label", "复制全部：所有标记 + 现场诊断、错误与交互");
	exportBtn.addEventListener("click", () => void copyReport());
	const marksOnlyBtn = acts.createEl("button", { cls: "wb-review-btn", text: "全部标记" });
	marksOnlyBtn.type = "button";
	marksOnlyBtn.setAttribute("aria-label", "仅复制所有标记清单，不带日志与交互现场");
	marksOnlyBtn.addEventListener("click", () => void copyReport(true));
	const contextBtn = acts.createEl("button", { cls: "wb-review-btn", text: "现场日志" });
	contextBtn.type = "button";
	contextBtn.setAttribute("aria-label", "只复制现场日志（最近交互与运行时错误，不含你的标记备注）");
	contextBtn.title = "只复制调试现场，不含标记里的备注";
	const clearBtn = acts.createEl("button", { cls: "wb-review-btn", text: "清空" });
	clearBtn.type = "button";
	clearBtn.addEventListener("click", () => {
		if (!marks.length) return;
		marks = [];
		save();
		renderLayer();
		renderPanel();
	});
	const exitBtn = acts.createEl("button", { cls: "wb-review-btn wb-review-btn-primary", text: "退出标记" });
	exitBtn.type = "button";
	exitBtn.addEventListener("click", () => setActive(false));

	const tip = panel.createDiv({
		cls: "wb-review-tip",
		text: "开启时点击任意元素即可记录；按 Esc 退出。只反馈一条请点该行「复制此条」；「现场日志」只复制调试信息，不含备注。",
	});
	tip.setAttribute("role", "note");

	const list = panel.createDiv({ cls: "wb-review-list" });
	if (!marks.length) {
		list.createDiv({ cls: "wb-review-empty", text: "还没有标记。点击界面上有问题的地方开始。" });
	}
	marks.forEach((m, i) => {
		const row = list.createDiv({ cls: "wb-review-item" });
		row.createSpan({ cls: "wb-review-no", text: String(i + 1) });
		const mid = row.createDiv({ cls: "wb-review-mid" });
		mid.createDiv({ cls: "wb-review-note", text: m.note || "（未填写备注）" });
		mid.createDiv({
			cls: "wb-review-meta",
			text: `${m.view || "当前视图"} · ${m.label}`,
			attr: { title: m.selector },
		});
		const copyOne = row.createEl("button", { cls: "wb-review-btn", text: "复制此条" });
		copyOne.type = "button";
		copyOne.setAttribute("aria-label", "只复制这一条：备注 + 元素 + 选择器，不带现场日志");
		copyOne.title = "只复制这一条（备注 + 元素 + 选择器）";
		copyOne.addEventListener("click", () => void copySingleMark(m));
		const loc = row.createEl("button", { cls: "wb-review-btn", text: "定位" });
		loc.type = "button";
		loc.addEventListener("click", () => focusMark(m));
		const del = row.createEl("button", { cls: "wb-review-btn", text: "删" });
		del.type = "button";
		del.setAttribute("aria-label", "删除这条标记");
		del.addEventListener("click", () => {
			marks = marks.filter((x) => x.id !== m.id);
			save();
			renderLayer();
			renderPanel();
		});
	});
}

function sceneLines(limitInteractions = 40, limitIssues = 30): string[] {
	const lines: string[] = [];
	const view =
		document.querySelector<HTMLElement>("[data-wb-view]")?.dataset.wbView ||
		document.querySelector<HTMLElement>(".workspace-leaf.mod-active .wb-view-root")?.dataset.wbView ||
		"未知";
	lines.push(`- 视图：${view}`);
	lines.push(`- 视口：${window.innerWidth}×${window.innerHeight}${window.innerWidth <= 640 ? "（窄屏/移动端）" : ""}`);
	// 2026-12-23：补主题与模拟移动端状态，复现布局问题时不用再口头说明环境。
	const dark = document.body.classList.contains("theme-dark");
	const simMobile = document.body.classList.contains("wb-sim-mobile");
	lines.push(`- 环境：${dark ? "暗色主题" : "浅色主题"}${simMobile ? " · 模拟移动端" : ""}`);
	const issues = runtimeIssues(limitIssues);
	if (issues.length) {
		lines.push("", "## 运行时错误 / 警告（新→旧）");
		issues.forEach((e) => {
			const detail = e.detail ? `（${e.detail.split("\n")[0].slice(0, 140)}）` : "";
			lines.push(`- [${e.level}] ${e.time} · ${e.message.slice(0, 220)}${detail}${e.context ? ` · ${e.context}` : ""}`);
		});
	}
	if (interactions.length) {
		lines.push("", "## 最近交互（复现路径，新→旧）");
		interactions.slice(-limitInteractions).reverse().forEach((x) => {
			lines.push(`- ${clock(x.ts)} ${x.kind} ${x.desc}`);
		});
	}
	return lines;
}

function fallbackCopy(text: string): void {
	const ta = document.body.createEl("textarea", { cls: "wb-review-fallback" });
	ta.value = text;
	ta.select();
	try {
		document.execCommand("copy");
	} catch {
		new Notice("复制失败，请检查剪贴板权限");
	}
	ta.remove();
}

async function copySceneContext(): Promise<void> {
	const lines = ["# 验收现场（交互诊断）", "", `生成时间：${new Date().toLocaleString()}`, ""];
	lines.push(...sceneLines());
	const text = lines.join("\n");
	try {
		await navigator.clipboard.writeText(text);
		new Notice("已复制当前现场（交互轨迹 + 运行时错误）");
	} catch {
		fallbackCopy(text);
		new Notice("已复制当前现场");
	}
}

async function copySingleMark(m: ReviewMark): Promise<void> {
	const text = formatSingleReviewMark(m);
	try {
		await navigator.clipboard.writeText(text);
		new Notice("已复制这条标记，可直接粘贴给助手");
	} catch {
		fallbackCopy(text);
		new Notice("已复制这条标记");
	}
}

async function copyReport(marksOnly = false): Promise<void> {
	if (marksOnly && !marks.length) {
		new Notice("还没有验收标记");
		return;
	}
	const lines: string[] = ["# 验收标记报告", "", `生成时间：${new Date().toLocaleString()}`, ""];
	if (!marksOnly) lines.push(...sceneLines());
	lines.push("", "## 标记清单");
	if (!marks.length) {
		lines.push("（未添加验收标记，仅导出当前现场）");
	}
	marks.forEach((m, i) => {
		lines.push(`${i + 1}. **${m.note || "（未填写备注）"}**`);
		lines.push(`   - 视图：${m.view || "未知"}`);
		lines.push(`   - 元素：${m.label}`);
		lines.push(`   - 选择器：\`${m.selector}\``);
		if (!marksOnly) {
			const before = interactionsBefore(m.ts ?? 0, 4);
			if (before.length) {
				lines.push(`   - 标记前操作：${before.map((x) => `${x.kind} ${x.desc}`).join(" → ")}`);
			}
		}
		lines.push("");
	});
	const text = lines.join("\n");
	try {
		await navigator.clipboard.writeText(text);
		new Notice(marksOnly ? `已复制标记问题（${marks.length} 条）` : `已复制验收报告（${marks.length} 条 + 现场诊断），可直接粘贴给助手`);
	} catch {
		fallbackCopy(text);
		new Notice(marksOnly ? "已复制标记问题" : "已复制验收报告");
	}
}

function closePop(): void {
	pop?.remove();
	pop = null;
}

function openNotePop(x: number, y: number, el: HTMLElement): void {
	closePop();
	const sel = selectorOf(el);
	const view =
		el.closest<HTMLElement>("[data-wb-view]")?.dataset.wbView ||
		document.querySelector<HTMLElement>("[data-wb-view]")?.dataset.wbView ||
		"";
	const box = document.body.createDiv({ cls: "wb-review-pop wb-review-ui" });
	box.style.left = `${Math.max(8, Math.min(window.innerWidth - 304, x))}px`;
	box.style.top = `${Math.max(8, Math.min(window.innerHeight - 156, y + 10))}px`;
	box.createDiv({ cls: "wb-review-pop-head", text: `标记：${labelOf(el)}` });
	const ta = box.createEl("textarea", {
		cls: "wb-review-input",
		attr: { placeholder: "这里有什么问题？（Enter 保存，Shift+Enter 换行）" },
	});
	const foot = box.createDiv({ cls: "wb-review-pop-foot" });
	const ok = foot.createEl("button", { cls: "wb-review-btn wb-review-btn-primary", text: "保存标记" });
	ok.type = "button";
	const cancel = foot.createEl("button", { cls: "wb-review-btn", text: "取消" });
	cancel.type = "button";
	const submit = (): void => {
		const note = ta.value.trim();
		if (!note) {
			new Notice("请先写一句问题描述");
			ta.focus();
			return;
		}
		marks.push({
			id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
			selector: sel,
			label: labelOf(el),
			view,
			note,
			ts: Date.now(),
		});
		save();
		closePop();
		renderLayer();
		renderPanel();
		new Notice(`已添加验收标记 #${marks.length}`);
	};
	ok.addEventListener("click", submit);
	cancel.addEventListener("click", () => closePop());
	ta.addEventListener("keydown", (ev) => {
		ev.stopPropagation();
		if (ev.isComposing || ev.keyCode === 229) return;
		if (ev.key === "Enter" && !ev.shiftKey) {
			ev.preventDefault();
			submit();
		} else if (ev.key === "Escape") {
			ev.preventDefault();
			closePop();
		}
	});
	pop = box;
	setTimeout(() => ta.focus(), 0);
}

function onOver(ev: MouseEvent): void {
	const el = ev.target as HTMLElement | null;
	if (!el || el.closest(".wb-review-ui")) {
		clearHover();
		return;
	}
	if (hoverEl === el) return;
	clearHover();
	hoverEl = el;
	el.classList.add("wb-review-hover");
}

function onClick(ev: MouseEvent): void {
	const el = ev.target as HTMLElement | null;
	if (!el || el.closest(".wb-review-ui")) return;
	ev.preventDefault();
	ev.stopPropagation();
	openNotePop(ev.clientX, ev.clientY, el);
}

function onKey(ev: KeyboardEvent): void {
	if (ev.key !== "Escape") return;
	if (pop) {
		closePop();
		return;
	}
	setActive(false);
}

function bind(): void {
	document.addEventListener("click", traceClick, true);
	document.addEventListener("keydown", traceKey, true);
	document.addEventListener("mouseover", onOver, true);
	document.addEventListener("click", onClick, true);
	document.addEventListener("keydown", onKey, true);
	window.addEventListener("scroll", schedulePins, true);
	window.addEventListener("resize", schedulePins);
}

function unbind(): void {
	document.removeEventListener("click", traceClick, true);
	document.removeEventListener("keydown", traceKey, true);
	document.removeEventListener("mouseover", onOver, true);
	document.removeEventListener("click", onClick, true);
	document.removeEventListener("keydown", onKey, true);
	window.removeEventListener("scroll", schedulePins, true);
	window.removeEventListener("resize", schedulePins);
}

function schedulePins(): void {
	if (raf) return;
	raf = requestAnimationFrame(() => {
		raf = 0;
		placePins();
	});
}

export function isReviewMarkerActive(): boolean {
	return active;
}

export function setActive(on: boolean): void {
	if (active === on) return;
	active = on;
	if (on) {
		marks = load();
		document.body.classList.add("wb-review-on");
		ensureUi();
		renderLayer();
		renderPanel();
		bind();
		new Notice("验收标记已开启：点击任意元素记录问题，Esc 退出");
	} else {
		clearHover();
		closePop();
		unbind();
		document.body.classList.remove("wb-review-on");
		layer?.remove();
		panel?.remove();
		layer = null;
		panel = null;
	}
}

export function toggleReviewMarker(): void {
	setActive(!active);
}

/** 把诊断发现的问题批量转成验收标记（供布局自检/视图诊断直接调用）。 */
export function addReviewMarks(
	items: Array<{ selector: string; label?: string; view?: string; note: string }>,
): number {
	if (!Array.isArray(items) || !items.length) return 0;
	const existing = new Set(marks.map((m) => `${m.selector}|${m.note}`));
	const now = Date.now();
	let added = 0;
	items.forEach((it, idx) => {
		const key = `${it.selector}|${it.note}`;
		if (existing.has(key)) return;
		let label = it.label || "";
		if (!label) {
			const el = resolveMark(it.selector);
			label = el ? labelOf(el) : it.selector;
		}
		marks.push({
			id: `${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
			selector: it.selector,
			label,
			view: it.view || "",
			note: it.note,
			ts: now,
		});
		existing.add(key);
		added++;
	});
	if (added) {
		save();
		if (active) {
			renderLayer();
			renderPanel();
		}
	}
	return added;
}

/**
 * 跨模块事件：布局自检等诊断工具通过 window 事件把问题列表送来，不互相 import。
 * 2026-12-30 审查修复：原先在模块顶层直接 addEventListener、卸载不摘 —— 插件每次重载都会
 * 叠一份旧模块实例的监听（旧闭包旧 DOM，dispatch 一次会连带旧实例弹幽灵面板）。
 * 改为由装配根（main.ts）按插件生命周期调用本函数，注册 / 清理都走 Plugin 的 registerDomEvent / register。
 */
export function installReviewMarkerHooks(
	registerDomEvent: (target: Window, type: string, handler: (ev: Event) => void) => void,
	registerCleanup: (fn: () => void) => void,
): void {
	registerDomEvent(window, "wb-review-toggle", () => toggleReviewMarker());
	registerDomEvent(window, "wb-review-add-marks", (ev: Event) => {
		const detail = (ev as CustomEvent).detail as
			| Array<{ selector: string; label?: string; view?: string; note: string }>
			| undefined;
		const added = addReviewMarks(detail ?? []);
		if (added && !active) setActive(true);
	});
	// 卸载时若面板还开着：拆掉全局监听、面板 DOM 与 body 类，重载后干干净净
	registerCleanup(() => {
		if (active) setActive(false);
	});
}