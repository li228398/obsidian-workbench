/**
 * 布局自检（开发工具，不是功能）
 *
 * 解决的问题：侧栏 / 主视图出现「卡片区只占上半屏 / 头卡浮在列表上 / 内容被裁一刀」时，
 * 肉眼只能看出「不对」，看不出**断在第几层、哪一块间距塌了**。这个工具给出：
 *   ① 最外根框 + 各子区域（头卡 / 切换行 / 列表区 / 底栏）+ 条目级组件，逐层画线框；
 *   ② 视口里挂图例，颜色 ↔ 区域名 ↔ 尺寸一一对应；
 *   ③ 实测值 + 每个视图往上 N 层容器写入 `.obsidian/vc-layout.json` / `.md`；
 *   ④ 与上一份快照比对几何差值，标出疑似塌陷 / 裁剪的容器层。
 *
 * 行为：开关态（再点关闭）；收起 / 展开 / 尺寸变化时实时重画线框；视图全部关闭后自动清层。
 * 红线：本模块独立存在、由命令 / ribbon / 头部菜单触发；业务视图不得内联临时自检代码。
 */
import type { App } from "obsidian";

/** 往上追溯的容器层数 */
const CHAIN_DEPTH = 8;

/** 历史日志保留的最近条数（超出截断最旧，防止无限膨胀） */
const HISTORY_MAX = 50;

/** 当前活动的探针覆盖层（开关态：再次调用即清除） */
let activeLayer: HTMLElement | null = null;
/** 观察器与定时器（关闭时一并断开，避免残留监听） */
let observers: Array<{ disconnect(): void }> = [];
let refreshTimer: number | null = null;

/** 清除探针线框与图例（幂等）。 */
export function clearProbe(): void {
	observers.forEach((o) => o.disconnect());
	observers = [];
	if (refreshTimer) {
		window.clearTimeout(refreshTimer);
		refreshTimer = null;
	}
	document.querySelectorAll("[data-vc-probe-layer]").forEach((n) => n.remove());
	activeLayer = null;
}

/** 探针当前是否处于开启态（供菜单勾选态读取）。 */
export function isProbeActive(): boolean {
	return !!activeLayer && activeLayer.isConnected;
}

/** 固定配色：按层级语义分配，同一位置永远同色，方便对照截图与 json */
const TIER_COLOR: Record<string, string> = {
	root: "#8e4ec6",
	head: "#0090ff",
	strip: "#e5484d",
	list: "#30a46c",
	footer: "#f76b15",
	item: "#d6409f",
	inner: "#12a594",
};

/** 兜底配色（超出已知层级时轮转） */
const PALETTE = [
	"#e5484d",
	"#0090ff",
	"#30a46c",
	"#f76b15",
	"#8e4ec6",
	"#d6409f",
	"#12a594",
	"#ab6400",
	"#6e56cf",
	"#2f6f3e",
];

/** 已知区域的中文名（类名命中时优先） */
const ZONE_NAME: Record<string, string> = {
	"vc-shell": "视图根",
	"vc-shell-head": "头卡区",
	"vc-shell-body": "列表卡",
	"vc-shell-zone": "附加卡",
	"vc-shell-scroll": "滚动层",
	"hd-hcard": "头卡",
	"so-root": "面板根",
	"so-body": "列表滚动层",
	"so-footer": "底栏",
	"lk-root": "体检外壳",
	"lk-panel": "页签面板",
	"lk-head": "头卡区(皮肤)",
};

/** 命名分区：从根向内；root 层直接用宿主元素 */
interface ZoneTier {
	key: string;
	label: string;
	selector: string | null;
}

const NAMED_TIERS: ZoneTier[] = [
	{ key: "head", label: "头卡", selector: ".hd-hcard" },
	{ key: "strip", label: "切换行", selector: ".hd-switch-strip" },
	{
		key: "list",
		label: "列表区",
		selector: ".vc-shell-body, .so-root, .lk-panel, .hdd-board, .hd-card, .hdd-board-list",
	},
	{ key: "footer", label: "底栏", selector: ".so-footer" },
];

/** 条目级选择器（列表区内的行 / 卡片条目） */
const ITEM_SELECTORS =
	".hdd-board-card, .hdd-board-list-item, .so-item, .lk-item, .hd-row, .hd-empty";

/** 组件级选择器（头部按钮 / 搜索 / 分段 / 统计瓦片 / 日历 / 图表等，便于查组件间距） */
const COMPONENT_SELECTORS = [
	".hd-hcard-acts",
	".hd-hbtn",
	".hd-task-btn",
	".hd-hcard-search",
	".hdd-board-chip",
	".hd-pill",
	".hdd-board-grid",
	"[class*='calendar']",
	"[class*='heat']",
	"[class*='hbar']",
	"[class*='chart']",
	"[class*='cadence']",
].join(",");

interface ZoneRecord {
	view: number;
	zone: string;
	sel: string;
	tier: string;
	color: string;
	w: number;
	h: number;
	top: number;
	bottom: number;
	left: number;
}

interface ChainRecord {
	view: number;
	i: number;
	cls: string;
	w: number;
	h: number;
	top: number;
	clientH: number;
	scrollH: number;
	clientW: number;
	scrollW: number;
	display: string;
	position: string;
	flex: string;
	height: string;
	minHeight: string;
	maxHeight: string;
	overflow: string;
	overflowX: string;
	overflowY: string;
	padding: string;
	margin: string;
	reasons: string[];
}

interface SnapshotZone {
	view: number;
	sel: string;
	h: number;
	w: number;
	top: number;
}

interface PreviousSnapshot {
	at: string;
	zones: SnapshotZone[];
}

interface EnvRecord {
	viewportW: number;
	viewportH: number;
	dpr: number;
	coarse: boolean;
	breakpoint: string;
	orientation: string;
	ua: string;
}

interface HostRecord {
	view: number;
	hostW: number;
	hostH: number;
	hostTop: number;
	hostLeft: number;
	leafW: number;
	leafH: number;
}

function zoneName(el: HTMLElement): string {
	for (const cls of Array.from(el.classList)) {
		const hit = ZONE_NAME[cls];
		if (hit) return hit;
	}
	return el.classList[0] || el.tagName.toLowerCase();
}

function shortCls(el: HTMLElement): string {
	return Array.from(el.classList).slice(0, 3).join(".") || el.tagName.toLowerCase();
}

/** 实测一层容器：几何 + 盒模型 + 疑似问题原因 */
function measureLayer(el: HTMLElement, win: Window, view: number, i: number): ChainRecord {
	const cs = win.getComputedStyle(el);
	const r = el.getBoundingClientRect();
	const clientH = el.clientHeight;
	const scrollH = el.scrollHeight;
	const clientW = el.clientWidth;
	const scrollW = el.scrollWidth;
	const reasons: string[] = [];

	if (r.height < 6) reasons.push("高度≈0");
	if (scrollH > clientH + 4 && /hidden|auto|scroll/.test(cs.overflow)) reasons.push("内容被裁剪");
	if (cs.height === "auto" && clientH < 6) reasons.push("未定高");

	return {
		view,
		i,
		cls: shortCls(el),
		w: Math.round(r.width),
		h: Math.round(r.height),
		top: Math.round(r.top),
		clientH,
		scrollH,
		clientW,
		scrollW,
		display: cs.display,
		position: cs.position,
		flex: cs.flex,
		height: cs.height,
		minHeight: cs.minHeight,
		maxHeight: cs.maxHeight,
		overflow: cs.overflow,
		overflowX: cs.overflowX,
		overflowY: cs.overflowY,
		padding: cs.padding,
		margin: cs.margin,
		reasons,
	};
}

/** 取视图根：优先外壳 / 面板根，回退到宿主元素 */
function viewRoot(hostEl: HTMLElement): HTMLElement | null {
	return (
		hostEl.querySelector<HTMLElement>(".vc-shell") ??
		hostEl.querySelector<HTMLElement>(".lk-root") ??
		hostEl.querySelector<HTMLElement>(".so-root") ??
		hostEl
	);
}

interface Collected {
	views: HTMLElement[];
	zones: ZoneRecord[];
	chain: ChainRecord[];
	hosts: HostRecord[];
	suspectChain: ChainRecord[];
}

/** 收集当前所有可见本插件视图的分区与容器链 */
function collect(doc: Document, win: Window): Collected {
	const views = Array.from(doc.querySelectorAll<HTMLElement>(".hd-owned-view")).filter((el) => {
		const r = el.getBoundingClientRect();
		return r.height >= 50 && r.width >= 50;
	});

	const zones: ZoneRecord[] = [];
	const chain: ChainRecord[] = [];
	const hosts: HostRecord[] = [];

	views.forEach((hostEl, viewIdx) => {
		const root = viewRoot(hostEl);
		if (!root) return;
		if (root.getBoundingClientRect().height < 50) return;

		const hostRect = hostEl.getBoundingClientRect();
		const leafEl = hostEl.closest<HTMLElement>(".workspace-leaf");
		const leafRect = leafEl?.getBoundingClientRect();
		hosts.push({
			view: viewIdx,
			hostW: Math.round(hostRect.width),
			hostH: Math.round(hostRect.height),
			hostTop: Math.round(hostRect.top),
			hostLeft: Math.round(hostRect.left),
			leafW: leafRect ? Math.round(leafRect.width) : 0,
			leafH: leafRect ? Math.round(leafRect.height) : 0,
		});

		// 往上 N 层容器链
		let el: HTMLElement | null = root;
		for (let i = 0; i < CHAIN_DEPTH && el; i++) {
			chain.push(measureLayer(el, win, viewIdx, i));
			el = el.parentElement;
		}

		const seen = new Set<Element>();
		const push = (target: HTMLElement, tier: string, label: string) => {
			if (seen.has(target)) return;
			const r = target.getBoundingClientRect();
			if (r.height < 6 || r.width < 6) return;
			seen.add(target);
			const color = TIER_COLOR[tier] ?? PALETTE[zones.length % PALETTE.length];
			zones.push({
				view: viewIdx,
				zone: label,
				sel: shortCls(target),
				tier,
				color,
				w: Math.round(r.width),
				h: Math.round(r.height),
				top: Math.round(r.top),
				bottom: Math.round(r.bottom),
				left: Math.round(r.left),
			});
		};

		// ① 最外根框
		push(hostEl, "root", "视图根");
		// ② 命名分区（头卡 / 切换行 / 列表区 / 底栏）
		for (const tier of NAMED_TIERS) {
			if (!tier.selector) continue;
			root.querySelectorAll<HTMLElement>(tier.selector).forEach((t) => push(t, tier.key, tier.label));
		}
		// ③ 条目级（列表区内的行 / 卡片条目）
		root.querySelectorAll<HTMLElement>(ITEM_SELECTORS).forEach((t) => push(t, "item", "条目"));
		// ④ 组件级（头部按钮 / 搜索 / 分段 / 日历 / 图表等）
		root.querySelectorAll<HTMLElement>(COMPONENT_SELECTORS).forEach((t) => push(t, "inner", "组件"));
	});

	return { views, zones, chain, hosts, suspectChain: chain.filter((c) => c.reasons.length > 0) };
}

/** 重画线框与图例（只动覆盖层，不写盘） */
function drawLayer(layer: HTMLElement, collected: Collected, win: Window): void {
	layer.querySelectorAll(".vc-probe-box, .vc-probe-legend").forEach((n) => n.remove());

	for (const z of collected.zones) {
		const box = document.createElement("div");
		box.className = "vc-probe-box";
		box.style.left = `${z.left}px`;
		box.style.top = `${z.top}px`;
		box.style.width = `${z.w}px`;
		box.style.height = `${z.h}px`;
		box.style.borderColor = z.color;
		const tag = document.createElement("span");
		tag.className = "vc-probe-tag";
		tag.style.background = z.color;
		tag.textContent = `${z.zone} ${z.w}×${z.h}`;
		box.appendChild(tag);
		layer.appendChild(box);
	}

	const legendEl = document.createElement("div");
	legendEl.className = "vc-probe-legend";
	const title = document.createElement("b");
	title.textContent = `布局自检 · 视口 ${win.innerWidth}×${win.innerHeight} · 可疑层 ${collected.suspectChain.length}`;
	legendEl.appendChild(title);
	collected.zones.slice(0, 24).forEach((z) => {
		const row = document.createElement("div");
		const i = document.createElement("i");
		i.style.background = z.color;
		row.appendChild(i);
		row.appendChild(document.createTextNode(`#${z.view + 1} ${z.zone} ${z.w}×${z.h}`));
		legendEl.appendChild(row);
	});
	layer.appendChild(legendEl);
}

function ensureStyle(doc: Document): void {
	if (doc.getElementById("vc-probe-style")) return;
	const style = doc.createElement("style");
	style.id = "vc-probe-style";
	style.textContent = `
.vc-probe-box{position:fixed;pointer-events:none;box-sizing:border-box;border:2px solid;border-radius:3px;z-index:99998}
.vc-probe-tag{position:absolute;left:0;top:-16px;padding:0 4px;border-radius:2px;color:#fff;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;white-space:nowrap}
.vc-probe-legend{position:fixed;left:8px;bottom:8px;z-index:99999;pointer-events:none;
  background:rgba(0,0,0,.82);color:#fff;border-radius:6px;padding:6px 8px;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;max-width:min(460px,90vw)}
.vc-probe-legend b{font-weight:600;display:block;margin-bottom:2px;font-size:11px}
.vc-probe-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
`;
	doc.head.appendChild(style);
}

/** 挂观察器：尺寸 / 类名（收起展开）/ 子树变化时防抖重测；视图关闭后自动清层 */
function attachObservers(app: App, win: Window): void {
	const schedule = () => {
		if (refreshTimer) window.clearTimeout(refreshTimer);
		refreshTimer = window.setTimeout(() => refresh(app, win), 200);
	};

	const resize = new ResizeObserver(schedule);
	const views = Array.from(document.querySelectorAll<HTMLElement>(".hd-owned-view"));
	views.forEach((v) => resize.observe(v));
	observers.push(resize);

	const mut = new MutationObserver(schedule);
	views.forEach((v) => mut.observe(v, { attributes: true, attributeFilter: ["class", "style"], subtree: true, childList: true }));
	observers.push(mut);

	win.addEventListener("resize", schedule);
	observers.push({ disconnect: () => win.removeEventListener("resize", schedule) });
}

/** 刷新覆盖层：无可见视图时自动清层 */
function refresh(app: App, win: Window): void {
	if (!isProbeActive() || !activeLayer) return;
	const collected = collect(document, win);
	if (!collected.views.length) {
		clearProbe();
		return;
	}
	drawLayer(activeLayer, collected, win);
}

export async function probeLayout(app: App): Promise<string> {
	const doc = document;
	const win = doc.defaultView;
	if (!win) return "布局自检：拿不到窗口，已跳过";

	// 开关态：探针已开启 → 再次调用即关闭，线框全部清除
	if (isProbeActive()) {
		clearProbe();
		return "布局自检：已关闭，线框已清除";
	}

	ensureStyle(doc);

	doc.querySelectorAll(".vc-probe-box, .vc-probe-legend, [data-vc-probe-layer]").forEach((n) => n.remove());
	const layer = doc.createElement("div");
	layer.setAttribute("data-vc-probe-layer", "1");
	doc.body.appendChild(layer);
	activeLayer = layer;

	const collected = collect(doc, win);
	if (!collected.views.length) {
		clearProbe();
		return "布局自检：没找到可见的本插件视图（先打开一个侧栏 / 主视图再试）";
	}

	drawLayer(layer, collected, win);
	attachObservers(app, win);

	// ④ 与上一份快照比对几何差值（先读旧 json，读不到就算首次快照）
	const { zones, chain, hosts, views, suspectChain } = collected;
	const dir = app.vault.configDir;
	let prevAt: string | null = null;
	let changed: Array<{ view: number; sel: string; zone: string; dh: number; dw: number; dt: number }> = [];
	try {
		const raw = await app.vault.adapter.read(`${dir}/vc-layout.json`);
		const prev = JSON.parse(raw) as PreviousSnapshot;
		prevAt = prev.at ?? null;
		const prevZone = new Map((prev.zones ?? []).map((z) => [`${z.view}:${z.sel}`, z]));
		changed = zones
			.map((z) => {
				const p = prevZone.get(`${z.view}:${z.sel}`);
				if (!p) return null;
				const dh = z.h - p.h;
				const dw = z.w - p.w;
				const dt = z.top - p.top;
				if (Math.abs(dh) > 4 || Math.abs(dw) > 4 || Math.abs(dt) > 2) {
					return { view: z.view, sel: z.sel, zone: z.zone, dh, dw, dt };
				}
				return null;
			})
			.filter((x): x is NonNullable<typeof x> => x !== null);
	} catch {
		prevAt = null;
		changed = [];
	}

	const env: EnvRecord = {
		viewportW: win.innerWidth,
		viewportH: win.innerHeight,
		dpr: win.devicePixelRatio || 1,
		coarse: win.matchMedia?.("(pointer: coarse)").matches ?? false,
		breakpoint: win.innerWidth <= 380 ? "窄(≤380)" : win.innerWidth <= 760 ? "中(381-760)" : "宽(>760)",
		orientation: win.innerWidth > win.innerHeight ? "横向" : "竖向",
		ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
	};

	const payload = {
		at: new Date().toISOString(),
		env,
		hosts,
		views: views.length,
		prevAt,
		changed,
		zones,
		chain,
	};

	const diffBlock: string[] = changed.length
		? [
				"| 视图 | 区域 | 类名 | Δ高 | Δ宽 | Δ顶 |",
				"| --- | --- | --- | --- | --- | --- |",
				...changed.map(
					(c) => `| #${c.view + 1} | ${c.zone} | \`${c.sel}\` | ${c.dh} | ${c.dw} | ${c.dt} |`
				),
			]
		: ["与上一份快照相比，卡片区几何无显著变化。"];

	const mdLines: string[] = [
		`# 布局自检 ${payload.at.replace("T", " ").slice(0, 19)}`,
		"",
		`视口 ${env.viewportW}×${env.viewportH}（${env.breakpoint} · ${env.orientation} · DPR ${env.dpr} · ${env.coarse ? "粗指针/触屏" : "细指针"}），可见本插件视图 ${views.length} 个，分区 ${zones.length} 个，可疑容器层 ${suspectChain.length} 个。`,
		prevAt ? `上一份快照：${prevAt.replace("T", " ").slice(0, 19)}。` : "首次快照，无上一份可比。",
		"",
		"## 宿主可用区域（移动端侧栏实际宽高）",
		"",
		"| 视图 | 宿主宽×高 | 距顶 | 距左 | leaf 宽×高 |",
		"| --- | --- | --- | --- | --- |",
		...hosts.map(
			(h) => `| #${h.view + 1} | ${h.hostW}×${h.hostH} | ${h.hostTop} | ${h.hostLeft} | ${h.leafW}×${h.leafH} |`
		),
		"",
		"## 分区实测",
		"",
		"| 视图 | 区域 | 层级 | 类名 | 宽×高 | 顶 → 底 | 颜色 |",
		"| --- | --- | --- | --- | --- | --- | --- |",
		...zones.map(
			(z) => `| #${z.view + 1} | ${z.zone} | ${z.tier} | \`${z.sel}\` | ${z.w}×${z.h} | ${z.top} → ${z.bottom} | ${z.color} |`
		),
		"",
		"## 容器链（从视图根往上 N 层）",
		"",
		"| 视图 | 层 | 类名 | 宽×高 | clientH/scrollH | display | flex | height | overflow | 可疑原因 |",
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
		...chain.map(
			(c) =>
				`| #${c.view + 1} | ${c.i} | \`${c.cls}\` | ${c.w}×${c.h} | ${c.clientH}/${c.scrollH} | ${c.display} | ${c.flex} | ${c.height} | ${c.overflow} | ${c.reasons.join("、") || "—"} |`
		),
		"",
		"## 与上一份快照差值",
		"",
		...diffBlock,
		"",
	];
	const md = mdLines.join("\n").replace(/\r?\n/g, "\r\n");

	try {
		await app.vault.adapter.write(`${dir}/vc-layout.json`, JSON.stringify(payload, null, 2));
		await app.vault.adapter.write(`${dir}/vc-layout.md`, md);
	} catch (e) {
		console.warn("[layout-probe] 记录失败", e);
	}

	// ⑤ 历史日志：每次开启自检追加一条（latest 快照仍单独覆盖），事后回看实测数据，不必靠截图
	try {
		let history: Array<Record<string, unknown>> = [];
		try {
			const rawHist = await app.vault.adapter.read(`${dir}/vc-layout-history.json`);
			const parsed = JSON.parse(rawHist);
			if (Array.isArray(parsed)) history = parsed;
		} catch {
			history = [];
		}
		history.push({
			at: payload.at,
			env,
			hosts,
			views: views.length,
			zoneCount: zones.length,
			zones: zones.map(({ view, zone, sel, w, h, top }) => ({ view, zone, sel, w, h, top })),
			suspects: suspectChain.map(({ view, i, cls, w, h, reasons }) => ({ view, i, cls, w, h, reasons })),
			changed,
		});
		if (history.length > HISTORY_MAX) history = history.slice(history.length - HISTORY_MAX);
		await app.vault.adapter.write(`${dir}/vc-layout-history.json`, JSON.stringify(history, null, 2));
	} catch (e) {
		console.warn("[layout-probe] 历史日志写入失败", e);
	}

	return `布局自检：${views.length} 个视图 / ${zones.length} 个分区 / ${suspectChain.length} 个可疑层，已写入 ${dir}/vc-layout.md（再次调用自检即关闭线框）`;
}
