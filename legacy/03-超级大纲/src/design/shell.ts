/**
 * 侧栏通用骨架（唯一实现，2026-12-10）
 *
 * 侧栏视图可用的空间结构完全一样：一张固定的头卡 + 一块可滚动的列表卡，
 * 需要时再加若干独立的卡片模块（日历 / 指标 / 提示）。以前每个视图自己在 CSS 里写
 * `height:100% / overflow:hidden / overflow-y:auto`，修一次漂一次，最后出现「头卡浮在
 * 列表上」「列表被裁成一条」这类只有个别视图才犯的毛病。这里把结构收成一处：
 *
 *   .vc-shell（视图根，定高 + 8px 内边距 + 8px 卡间距，自己绝不滚动）
 *     └ .vc-shell-head（头卡区，flex:0 0 auto，不 sticky；里面就是 .hd-hcard 那张卡）
 *     └ .vc-shell-zone（可选：日历等额外卡片模块，各占一张卡）
 *     └ .vc-shell-body（列表卡，flex:1 + min-height:0，圆角 + 描边 + overflow:hidden）
 *          └ .vc-shell-scroll（唯一滚动层，flex:1 + overflow-y:auto）
 *
 * 两种用法：
 *   mode:"scroll"（默认）—— 视图没有自己的滚动容器，把内容画进 `scroll`。
 *   mode:"inner"  —— 视图自带滚动容器（列表容器上已有 flex:1 + overflow-y:auto），
 *                    把内容画进 `body`，滚动交给它自己的列表容器。
 *
 * 铁律：
 *   1. 视图根一律走 mountShell()，不许再给视图根写 height / overflow。
 *   2. 头卡必须挂到 `head` 上，不许留在滚动层里。
 *   3. 卡片模块（日历等）用 shellZone() 建，不要塞进列表里当一行。
 *   4. 不要用「根滚动 + 头卡 sticky」——侧栏里根高度链算不出来，头会浮在列表上。
 *   5. 高度不要靠 CSS 百分比猜：骨架 mountShell() 时会把 leaf 实测高度写成
 *      `--vc-leaf-h` 兜住外层（详见 fitShellToLeaf），视图自己不许再量 / 再定高。
 */

export type ShellMode = "scroll" | "inner";

export interface ShellHandle {
	/** 视图根（= host，已加 .vc-shell） */
	root: HTMLElement;
	/** 头卡容器：固定不滚 */
	head: HTMLElement;
	/** 剩余区：flex 容器，不自滚 */
	body: HTMLElement;
	/** 唯一滚动层；mode:"inner" 时与 body 同一个元素 */
	scroll: HTMLElement;
}

const HEAD_CLS = "vc-shell-head";
const BODY_CLS = "vc-shell-body";
const SCROLL_CLS = "vc-shell-scroll";

/** leaf 实测高度的自定义属性名（写在外层 .workspace-leaf-content 上，CSS 用它定高） */
const LEAF_H_VAR = "--vc-leaf-h";

/**
 * 让骨架替它上面的两层容器兜底（2026-12-10 实测后加）。
 *
 * 实机数据：`.workspace-leaf` 776 高，里面 `.workspace-leaf-content` 却只有 258 ——
 * 平台的 `height:100%` 在这个 leaf 上没算出父高（leaf 带 `contain: strict`，且它是
 * flex 项），于是 `.view-content` 只拿到 213，卡片区缩在上半截；头卡一「放下」，
 * 内容变更矮、裁剪线更靠上。
 *
 * 所以这里不跟 CSS 猜高度：直接把 leaf 的**实测**高度写到 `--vc-leaf-h`，
 * 由 CSS 给 `.workspace-leaf-content` 定高（见 styles.css 同名注释），
 * 再用 ResizeObserver 跟着侧栏拖拽 / 窗口缩放更新。视图关掉时断开（不留下脏值）。
 */
function fitShellToLeaf(host: HTMLElement): void {
	const leaf = host.closest<HTMLElement>(".workspace-leaf");
	const box = leaf?.querySelector<HTMLElement>(":scope > .workspace-leaf-content");
	if (!leaf || !box) return; // 不在 leaf 里（模态 / 独立窗口）就交给 CSS 的百分比兜底
	let frame = 0;
	const ro = new ResizeObserver(() => schedule());
	function apply(): void {
		frame = 0;
		if (!host.isConnected) {
			ro.disconnect();
			return;
		}
		const h = Math.round(leaf!.clientHeight);
		// 折叠中 / 隐藏实例会量到很小的值，别写进去（否则整块卡片区会被压扁）
		if (h < 120) return;
		box!.style.setProperty(LEAF_H_VAR, `${h}px`);
	}
	function schedule(): void {
		if (!frame) frame = requestAnimationFrame(apply);
	}
	ro.observe(leaf);
	schedule();
}

export interface MountShellOptions {
	/** 滚动方式，默认 "scroll" */
	mode?: ShellMode;
	/** 画在滚动层上的视图自己的皮肤类（内边距 / 局部配色），几何仍由骨架负责 */
	scrollCls?: string;
	/** 画在头卡容器上的视图自己的皮肤类 */
	headCls?: string;
}

/**
 * 幂等：同一个 host 上反复调用只补结构、不重建。
 * 调用方照旧自己 empty() 要重画的那一层（head / body / scroll）。
 */
export function mountShell(host: HTMLElement, opts: MountShellOptions = {}): ShellHandle {
	const mode: ShellMode = opts.mode ?? "scroll";
	host.addClass("vc-shell");

	let head = host.querySelector<HTMLElement>(`:scope > .${HEAD_CLS}`);
	let body = host.querySelector<HTMLElement>(`:scope > .${BODY_CLS}`);
	if (!head || !body) {
		// 首次接管：清掉视图此前散装写在根上的内容，避免与新结构重复
		host.empty();
		head = host.createDiv({ cls: HEAD_CLS });
		body = host.createDiv({ cls: BODY_CLS });
	}
	// 头卡永远排在最前（视图若曾把 body 插到前面，这里纠正一次）
	if (host.firstElementChild !== head) host.insertBefore(head, host.firstElementChild);
	body.toggleClass("is-inner", mode === "inner");

	let scroll: HTMLElement;
	if (mode === "inner") {
		scroll = body;
	} else {
		let layer = body.querySelector<HTMLElement>(`:scope > .${SCROLL_CLS}`);
		if (!layer) layer = body.createDiv({ cls: SCROLL_CLS });
		scroll = layer;
	}
	if (opts.scrollCls) scroll.addClass(opts.scrollCls);
	if (opts.headCls) head.addClass(opts.headCls);
	fitShellToLeaf(host);
	return { root: host, head, body, scroll };
}

/**
 * 额外卡片模块（日历 / 指标条 / 说明卡）—— **独立一张卡**，插在列表卡之前。
 *
 * 用途：视图除头卡和列表之外还有横向内容时，不要塞进列表里当一行（那会让
 * 「列表卡」变成「什么都有的大杂烩」，滚动与卡片边界都失守）。
 *
 * 位置：默认插在 body 之前；`after: "body"` 时插在列表卡之后。
 * 幂等：同一个 key 反复调用只复用同一张卡，不叠加。
 */
export function shellZone(
	shell: ShellHandle,
	key: string,
	opts: { cls?: string; after?: "body" } = {}
): HTMLElement {
	const cls = ["vc-shell-zone", opts.cls, `is-${key}`].filter(Boolean).join(" ");
	const existing = shell.root.querySelector<HTMLElement>(`:scope > .vc-shell-zone.is-${key}`);
	if (existing) {
		if (opts.cls) existing.addClass(opts.cls);
		return existing;
	}
	const el = shell.root.createDiv({ cls });
	if (opts.after === "body") shell.root.appendChild(el);
	else shell.root.insertBefore(el, shell.body);
	return el;
}
