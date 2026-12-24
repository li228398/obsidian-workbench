/**
 * 批二 A0-2c · 卡片工作台旗舰壳（docs/132 起，2026-12-15 返工二）
 * ------------------------------------------------------------------
 * 蓝图 §一技术规格：双中枢按 S 档升格——独立令牌层（卡片工作台 `--hb-wb-*`）+
 * 运行时补充层，与记忆森林 injectEcoStyles 同规格。
 *
 * 季节归属（docs/132 拍板）：卡片工作台 = 01 的实体浏览面 → 春（青绿烟雨）。
 * 质感三层（四季视觉方向 §五「质感不是配色」）：
 *   底材层 = 宣纸米白 + feTurbulence 纸纤维纹 + 左上柔光；
 *   装饰层 = 页首 110px 烟雨远山 SVG（三层青灰绿渐层 + 山脚雾带 + 近坡嫩芽点）；
 *   结构层 = 衬线题字 + 数据带等宽数字 + 1px 分隔（在视图 TS 里装配）。
 * 纪律：装饰全部 aria-hidden + pointer-events:none；透明度 ≤25%；动效不做；
 * 暗色单独取值不反相；移动端藏细纹理只留底色。
 *
 * 注入方式：style 节点 + 内容同一性短路（照 02 injectEcoStyles.ts:1136 模式），热更新安全。
 * 作用域：全部规则锁 `.vc-cw[data-season="spring"]`，不外溢；0 !important；类名只新增
 * `vc-cw-hero*` / `vc-cw-inspect*` / `vc-cw-card-actions` 三个族，不碰搬迁件类名语义。
 *
 * A0-2c 返工二（2026-12-15）：
 *   - 裁剪根治：hero 作为列 flex 子项必须 `flex:0 0 auto`（防被 flow 压缩），
 *     body 不换行、快捷组 `flex:0 0 auto`，按钮 28px 固定尺寸，不再被底边切掉下半截。
 *   - 质感收敛：去亮去飘，底色压回宣纸暖白，强调色压成深叶绿，卡片两层软阴影，
 *     春季意象落在远山近坡嫩芽与柔光上，不靠平涂填色。
 */

const STYLE_ID = "wb-card-workspace-skin";

const CSS = `
/* ── 独立令牌层 --hb-wb-*：2026-12-19 起全部桥接到 tokens.css 的 --wb-season-* 唯一真源 ──
 * 这里只留「春季卡片工作台」的语义别名与阴影，不再写第二套色值；暗色随 [data-season] 自动接管。 */
.vc-cw[data-season="spring"] {
  position: relative; /* ::before 纹理的定位上下文（legacy .vc-cw 可能没有，这里兜住） */
  --hb-wb-paper: var(--wb-season-paper);
  --hb-wb-rise: var(--wb-season-raised);
  --hb-wb-ink: var(--wb-season-ink);
  --hb-wb-ink2: var(--wb-season-ink-2);
  --hb-wb-ink3: color-mix(in srgb, var(--wb-season-ink-2) 62%, var(--wb-season-raised));
  --hb-wb-accent: var(--wb-season-accent);
  --hb-wb-accent-soft: var(--wb-season-accent-wash);
  --hb-wb-bud: var(--wb-season-accent-deep);
  --hb-wb-sakura: var(--wb-season-accent-2);
  --hb-wb-sky: var(--wb-season-aux);
  --hb-wb-line: var(--wb-season-line);
  --hb-wb-shadow: rgba(41, 50, 43, 0.10);
  --hb-wb-shadow-lg: rgba(41, 50, 43, 0.14);
  --hb-wb-serif: "WB Serif SC", "Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif;
  --hb-wb-mono: "WB Mono", "JetBrains Mono", ui-monospace, Consolas, monospace;
  /* 底材层：纸底 + 左上柔光，不是一块平涂 */
  background:
    radial-gradient(130% 90% at 18% -10%, rgba(255, 255, 255, 0.36), transparent 58%),
    var(--hb-wb-paper);
}

/* 底材层 · 纸纤维纹（feTurbulence data URI，opacity 5%，盖在底色上不进内容层） */
.vc-cw[data-season="spring"]::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.05;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/><feColorMatrix type='saturate' values='0'/></filter><rect width='140' height='140' filter='url(%23n)'/></svg>");
}
body.theme-dark .vc-cw[data-season="spring"]::before {
  mix-blend-mode: screen;
  opacity: 0.04;
}

/* 暗色：色板由 tokens.css 的 body.theme-dark 派生档接管，这里只换柔光与阴影深度 */
body.theme-dark .vc-cw[data-season="spring"] {
  --hb-wb-shadow: rgba(0, 0, 0, 0.40);
  --hb-wb-shadow-lg: rgba(0, 0, 0, 0.45);
  background:
    radial-gradient(130% 90% at 18% -10%, rgba(255, 255, 255, 0.05), transparent 58%),
    var(--hb-wb-paper);
}

/* 卡片底色对齐浮起纸：两层软阴影（近处贴边 + 远处抬升），只换三件外壳属性，搬迁件类名语义不动 */
.vc-cw[data-season="spring"] .vc-cw-card {
  background: var(--hb-wb-rise);
  border-color: var(--hb-wb-line);
  box-shadow:
    0 1px 2px var(--hb-wb-shadow),
    0 4px 12px var(--hb-wb-shadow-lg);
}

/* ── 头部卡（hero）：衬线题字 + 数据带 + 快捷入口；页首烟雨远山压在其上 ── */
.vc-cw[data-season="spring"] .vc-cw-hero {
  position: relative;
  /* 裁剪根治：hero 是 main 列 flex 子项，必须锁死不收缩；overflow 只裁远山，不裁正文 */
  flex: 0 0 auto;
  overflow: hidden;
  background: var(--hb-wb-rise);
  border-bottom: 1px solid var(--hb-wb-line);
  padding: var(--wb-sp-4, 16px) var(--wb-sp-4, 16px) var(--wb-sp-3, 12px);
}
.vc-cw[data-season="spring"] .vc-cw-hero-mtn {
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: 110px;
  pointer-events: none;
}
/* 山脚雾带：横向白雾渐隐，像雨雾漫过山腰 */
.vc-cw[data-season="spring"] .vc-cw-hero::after {
  content: "";
  position: absolute;
  inset-inline: 0;
  top: 56px;
  height: 54px;
  pointer-events: none;
  background: linear-gradient(180deg, transparent, rgba(255, 255, 255, 0.28) 62%, var(--hb-wb-rise) 100%);
}
body.theme-dark .vc-cw[data-season="spring"] .vc-cw-hero::after {
  background: linear-gradient(180deg, transparent, rgba(36, 33, 28, 0.5) 62%, var(--hb-wb-rise) 100%);
}

.vc-cw[data-season="spring"] .vc-cw-hero-body {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--wb-sp-4, 16px);
  flex-wrap: nowrap;
  min-width: 0;
}
.vc-cw[data-season="spring"] .vc-cw-hero-body > :first-child {
  min-width: 0;
  flex: 1 1 auto;
}
.vc-cw[data-season="spring"] .vc-cw-hero-title {
  font-family: var(--hb-wb-serif);
  font-size: var(--wb-fs-20, 20px);
  line-height: var(--wb-lh-tight, 1.35);
  color: var(--hb-wb-ink);
  letter-spacing: 0.04em;
}
/* 湿边水彩晕：全视图只此一处，标「当前范围」——加重底色与字色，让选中范围一眼可辨 */
.vc-cw[data-season="spring"] .vc-cw-hero-scope {
  display: inline-flex;
  align-items: center;
  font-size: var(--wb-fs-11, 11px);
  font-weight: 600;
  color: var(--hb-wb-accent);
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--hb-wb-accent-soft);
  margin-top: var(--wb-sp-1, 4px);
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick {
  display: flex;
  align-items: center;
  gap: var(--wb-sp-2, 8px);
  flex: 0 0 auto;
  flex-wrap: nowrap;
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick .vc-cw-icon-btn {
  color: var(--hb-wb-ink2);
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: var(--wb-r-chip, 6px);
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick .vc-cw-icon-btn:hover {
  color: var(--hb-wb-accent);
  background: var(--hb-wb-accent-soft);
}

/* 数据带：≤4 格等宽，数字 tabular-nums，标签 11px，底边对齐 */
.vc-cw[data-season="spring"] .vc-cw-hero-stats {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--wb-sp-2, 8px);
  margin-top: var(--wb-sp-3, 12px);
  border-top: 1px solid var(--hb-wb-line);
  padding-top: var(--wb-sp-2, 8px);
  flex: 0 0 auto;
}
.vc-cw[data-season="spring"] .vc-cw-hero-stat {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}
.vc-cw[data-season="spring"] .vc-cw-hero-stat .k {
  font-size: var(--wb-fs-11, 11px);
  color: var(--hb-wb-ink2);
}
.vc-cw[data-season="spring"] .vc-cw-hero-stat .v {
  font-family: var(--hb-wb-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--wb-fs-15, 15px);
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-hero-stat.is-warn .v {
  color: var(--hb-wb-sakura);
}
@media (max-width: 640px) {
  .vc-cw[data-season="spring"] .vc-cw-hero-body {
    flex-wrap: wrap;
  }
  .vc-cw[data-season="spring"] .vc-cw-hero-stats {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* ── 体检摘要行 + 底部临时展开区（2026-12-24）：卡内只留摘要，详情在底部纸面抽屉 ── */
.vc-cw[data-season="spring"] .vc-cw-cross-info {
  color: var(--hb-wb-ink2);
}
.vc-cw[data-season="spring"] .vc-cw-cross-info:hover {
  background: var(--hb-wb-accent-soft);
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-cross-chev {
  color: var(--hb-wb-ink3);
}
.vc-cw[data-season="spring"] .vc-cw-card.is-inspecting {
  border-color: var(--hb-wb-accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--hb-wb-accent) 35%, transparent),
    0 4px 12px var(--hb-wb-shadow-lg);
}
.vc-cw[data-season="spring"] .vc-cw-inspect {
  background: var(--hb-wb-rise);
  border-top-color: var(--hb-wb-line);
  box-shadow: 0 -8px 24px var(--hb-wb-shadow-lg);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-kicker {
  color: var(--hb-wb-ink3);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-title {
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-close {
  color: var(--hb-wb-ink2);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-close:hover {
  background: var(--hb-wb-accent-soft);
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-seg {
  background: color-mix(in srgb, var(--hb-wb-ink) 4%, transparent);
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-seg:hover {
  background: var(--hb-wb-accent-soft);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-k {
  color: var(--hb-wb-ink3);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-v {
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-seg[data-seg="changes"] .vc-cw-inspect-v {
  color: var(--hb-wb-accent);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-v.is-del,
.vc-cw[data-season="spring"] .vc-cw-inspect-v.is-warn {
  color: var(--hb-wb-sakura);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-go {
  color: var(--hb-wb-ink3);
}
.vc-cw[data-season="spring"] .vc-cw-inspect-seg:hover .vc-cw-inspect-go {
  color: var(--hb-wb-accent);
}

/* ── 动作行（单元一）：次按钮口径——透明底 + 图标 + 短文案，不白底描边 ── */
.vc-cw[data-season="spring"] .vc-cw-card-actions {
  display: flex;
  align-items: center;
  gap: var(--wb-sp-2, 8px);
}
.vc-cw[data-season="spring"] .vc-cw-act {
  display: inline-flex;
  align-items: center;
  gap: var(--wb-sp-2, 8px);
  padding: 2px 6px;
  border: none;
  border-radius: var(--wb-r-chip, 6px);
  background: transparent;
  color: var(--hb-wb-ink2);
  font-size: var(--wb-fs-11, 11px);
  line-height: var(--wb-lh-tight, 1.35);
  cursor: pointer;
  box-shadow: none;
}
.vc-cw[data-season="spring"] .vc-cw-act:hover {
  color: var(--hb-wb-accent);
  background: var(--hb-wb-accent-soft);
}
.vc-cw[data-season="spring"] .vc-cw-act:focus-visible {
  outline: 2px solid var(--hb-wb-accent);
  outline-offset: 1px;
}
.vc-cw[data-season="spring"] .vc-cw-act .vc-cw-act-ico {
  display: inline-flex;
}
.vc-cw[data-season="spring"] .vc-cw-act .vc-cw-act-ico svg {
  width: var(--wb-ico-12, 12px);
  height: var(--wb-ico-12, 12px);
}

/* ── 卡片节奏：间距收到 8px 主步长；摘要不强行撑高，短摘要不留空缝 ── */
.vc-cw[data-season="spring"] .vc-cw-card {
  gap: var(--wb-sp-2, 8px);
}
.vc-cw[data-season="spring"] .vc-cw-card-excerpt {
  min-height: 0;
}

/* ── 选中态：春绿底 + 1.5px 主色边 + 主色勾，当前卡片一眼可辨（不只改底色） ── */
.vc-cw[data-season="spring"] .vc-cw-card.is-selected {
  border-color: var(--hb-wb-accent);
  background: color-mix(in srgb, var(--hb-wb-accent) 9%, var(--hb-wb-rise));
  box-shadow:
    0 1px 2px var(--hb-wb-shadow),
    0 4px 12px var(--hb-wb-shadow-lg),
    inset 0 0 0 1px var(--hb-wb-accent);
}
.vc-cw[data-season="spring"] .vc-cw-card.is-selected .vc-cw-check {
  color: var(--hb-wb-accent);
}

/* ── 导航选中态：浅春绿底 + 左侧 3px 主色条 + 主色字，当前范围一眼可辨 ── */
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-active,
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-nest.is-active > .vc-cw-nav-main {
  background: var(--hb-wb-accent-soft);
  color: var(--hb-wb-accent);
  box-shadow: inset 3px 0 0 var(--hb-wb-accent);
}
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-active .vc-cw-nav-label,
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-nest.is-active > .vc-cw-nav-main .vc-cw-nav-label {
  color: var(--hb-wb-accent);
  font-weight: 600;
}

/* 文件夹直属文件预览开关（行内常驻，不藏在右键菜单） */
.vc-cw[data-season="spring"] .vc-cw-nav-filetoggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--wb-r-chip, 6px);
  color: var(--hb-wb-ink3);
  cursor: pointer;
  flex: none;
}
.vc-cw[data-season="spring"] .vc-cw-nav-filetoggle:hover {
  color: var(--hb-wb-accent);
  background: var(--hb-wb-accent-soft);
}
.vc-cw[data-season="spring"] .vc-cw-nav-filetoggle.is-on {
  color: var(--hb-wb-accent);
}

/* 移动端：藏细纹理与远山，只留底色与结构 */
@media (max-width: 640px) {
  .vc-cw[data-season="spring"]::before,
  .vc-cw[data-season="spring"] .vc-cw-hero-mtn,
  .vc-cw[data-season="spring"] .vc-cw-hero::after {
    display: none;
  }
}
`;

let injectedEl: HTMLStyleElement | null = null;
let injectedCSS: string | null = null;

/** 注入一次；内容同一性短路（照 02 injectEcoStyles 模式），热更新安全。 */
export function injectCardWorkspaceSkin(): void {
	if (typeof document === "undefined") return;
	if (injectedEl && injectedEl.isConnected && injectedCSS === CSS) return;
	let el: HTMLStyleElement | null =
		injectedEl && injectedEl.isConnected
			? injectedEl
			: (document.getElementById(STYLE_ID) as HTMLStyleElement | null);
	if (el) {
		if (el.textContent !== CSS) el.textContent = CSS;
	} else {
		el = document.createElement("style");
		el.id = STYLE_ID;
		el.textContent = CSS;
		document.head.appendChild(el);
	}
	injectedEl = el;
	injectedCSS = CSS;
}

/** 页首烟雨远山：三层青灰绿渐层（远→近 fill .10/.14/.18）+ 近坡嫩芽点，aria-hidden + pointer-events:none。 */
export function buildMountainSvg(): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = "vc-cw-hero-mtn";
	wrap.setAttribute("aria-hidden", "true");
	const NS = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 600 110");
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("width", "100%");
	svg.setAttribute("height", "100%");
	const layers: Array<[string, string]> = [
		["M0 110 L0 72 Q90 26 170 56 T340 52 T520 64 L600 54 L600 110 Z", "var(--wb-season-accent)"],
		["M0 110 L0 86 Q120 46 230 72 T440 66 L600 82 L600 110 Z", "var(--wb-season-accent)"],
		["M0 110 L0 98 Q140 70 300 90 T600 92 L600 110 Z", "var(--wb-season-accent-deep)"],
	];
	layers.forEach(([d, fill], i) => {
		const p = document.createElementNS(NS, "path");
		p.setAttribute("d", d);
		p.setAttribute("fill", fill);
		p.setAttribute("opacity", String(0.12 + i * 0.05));
		svg.appendChild(p);
	});
	// 近坡嫩芽：三两株小点（春季意象），opacity 不超 25%，不进内容层
	const buds: Array<[number, number, number]> = [
		[118, 96, 3.2],
		[292, 91, 2.6],
		[462, 94, 3.0],
	];
	for (const [x, y, r] of buds) {
		const bud = document.createElementNS(NS, "ellipse");
		bud.setAttribute("cx", String(x));
		bud.setAttribute("cy", String(y));
		bud.setAttribute("rx", String(r * 0.7));
		bud.setAttribute("ry", String(r));
		bud.setAttribute("fill", "var(--wb-season-accent-deep)");
		bud.setAttribute("opacity", "0.22");
		svg.appendChild(bud);
	}
	wrap.appendChild(svg);
	return wrap;
}
