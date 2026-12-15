/**
 * 批二 A0-2b · 卡片工作台旗舰壳（docs/132，2026-12-15）
 * ------------------------------------------------------------------
 * 蓝图 §一技术规格：双中枢按 S 档升格——独立令牌层（卡片工作台 `--hb-wb-*`）+
 * 运行时补充层，与记忆森林 injectEcoStyles 同规格。
 *
 * 季节归属（docs/132 拍板）：卡片工作台 = 01 的实体浏览面 → 春（青绿烟雨）。
 * 质感三层（四季视觉方向 §五「质感不是配色」）：
 *   底材层 = 宣纸米白 + feTurbulence 纸纤维纹 + 左上柔光；
 *   装饰层 = 页首 120px 烟雨远山 SVG（三层青灰绿渐层 + 山脚雾带）+ 湿边水彩晕一处（当前范围）；
 *   结构层 = 衬线题字 + 数据带等宽数字 + 1px 分隔（在视图 TS 里装配）。
 * 纪律：装饰全部 aria-hidden + pointer-events:none；透明度 ≤25%；动效不做（一次性入场也省，
 * prefers-reduced-motion 无需处理）；暗色单独取值不反相；移动端藏细纹理只留底色。
 *
 * 注入方式：style 节点 + 内容同一性短路（照 02 injectEcoStyles.ts:1136 模式），热更新安全。
 * 作用域：全部规则锁 `.vc-cw[data-season="spring"]`，不外溢；0 !important；类名只新增
 * `vc-cw-hero*` / `vc-cw-cross-seg` / `vc-cw-card-actions` 三个族，不碰搬迁件类名语义。
 */

const STYLE_ID = "wb-card-workspace-skin";

const CSS = `
/* ── 独立令牌层 --hb-wb-*（春季复合配色，四季视觉方向 §二）── */
.vc-cw[data-season="spring"] {
  position: relative; /* ::before 纹理的定位上下文（legacy .vc-cw 可能没有，这里兜住） */
  --hb-wb-paper: #F4F1E7;
  --hb-wb-rise: #FCFAF4;
  --hb-wb-ink: #2B362F;
  --hb-wb-ink2: #6E7A70;
  --hb-wb-ink3: #9AA39A;
  --hb-wb-accent: #6F9A7A;
  --hb-wb-accent-light: #DDE9D8;
  --hb-wb-sakura: #E7B7B0;
  --hb-wb-sky: #BCD3D8;
  --hb-wb-line: #DDE3D5;
  --hb-wb-shadow: rgba(43, 54, 47, 0.08);
  --hb-wb-serif: "WB Serif SC", "Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif;
  --hb-wb-mono: "WB Mono", "JetBrains Mono", ui-monospace, Consolas, monospace;
  /* 底材层：纸底 + 左上柔光，不是一块平涂 */
  background:
    radial-gradient(120% 80% at 20% 0%, rgba(255, 255, 255, 0.42), transparent 60%),
    var(--hb-wb-paper);
}

/* 底材层 · 纸纤维纹（feTurbulence data URI，opacity 6%，盖在底色上不进内容层） */
.vc-cw[data-season="spring"]::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.06;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/><feColorMatrix type='saturate' values='0'/></filter><rect width='140' height='140' filter='url(%23n)'/></svg>");
}
body.theme-dark .vc-cw[data-season="spring"]::before {
  mix-blend-mode: screen;
  opacity: 0.04;
}

/* 暗色：单独取值不反相（底材换深纸、装饰降对比） */
body.theme-dark .vc-cw[data-season="spring"] {
  --hb-wb-paper: #26221D;
  --hb-wb-rise: #2E2A24;
  --hb-wb-ink: #E8E6E0;
  --hb-wb-ink2: #A6A39C;
  --hb-wb-ink3: #7C796F;
  --hb-wb-accent: #8FAE96;
  --hb-wb-accent-light: #3A4638;
  --hb-wb-sakura: #B98A86;
  --hb-wb-sky: #8FA6AB;
  --hb-wb-line: #3A3A33;
  --hb-wb-shadow: rgba(0, 0, 0, 0.4);
  background:
    radial-gradient(120% 80% at 20% 0%, rgba(255, 255, 255, 0.05), transparent 60%),
    var(--hb-wb-paper);
}

/* 卡片底色对齐浮起纸（只换三件外壳属性，搬迁件类名语义不动） */
.vc-cw[data-season="spring"] .vc-cw-card {
  background: var(--hb-wb-rise);
  border-color: var(--hb-wb-line);
  box-shadow: 0 1px 2px var(--hb-wb-shadow);
}

/* ── 头部卡（hero）：衬线题字 + 数据带 + 快捷入口；页首烟雨远山压在其上 ── */
.vc-cw[data-season="spring"] .vc-cw-hero {
  position: relative;
  overflow: hidden;
  background: var(--hb-wb-rise);
  border-bottom: 1px solid var(--hb-wb-line);
  padding: var(--wb-sp-4, 16px) var(--wb-sp-4, 16px) var(--wb-sp-3, 12px);
}
.vc-cw[data-season="spring"] .vc-cw-hero-mtn {
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: 120px;
  pointer-events: none;
}
/* 山脚雾带：横向白雾渐隐，像雨雾漫过山腰 */
.vc-cw[data-season="spring"] .vc-cw-hero::after {
  content: "";
  position: absolute;
  inset-inline: 0;
  top: 64px;
  height: 56px;
  pointer-events: none;
  background: linear-gradient(180deg, transparent, rgba(255, 255, 255, 0.30) 62%, var(--hb-wb-rise) 100%);
}
body.theme-dark .vc-cw[data-season="spring"] .vc-cw-hero::after {
  background: linear-gradient(180deg, transparent, rgba(38, 34, 29, 0.5) 62%, var(--hb-wb-rise) 100%);
}

.vc-cw[data-season="spring"] .vc-cw-hero-body {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--wb-sp-4, 16px);
  flex-wrap: wrap;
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
  background: var(--hb-wb-accent-light);
  margin-top: var(--wb-sp-1, 4px);
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick {
  display: flex;
  align-items: center;
  gap: var(--wb-sp-2, 8px);
  flex: 0 0 auto;
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick .vc-cw-icon-btn {
  color: var(--hb-wb-ink2);
  min-width: 28px;
  min-height: 28px;
}
.vc-cw[data-season="spring"] .vc-cw-hero-quick .vc-cw-icon-btn:hover {
  color: var(--hb-wb-accent);
  background: var(--hb-wb-accent-light);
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
  .vc-cw[data-season="spring"] .vc-cw-hero-stats {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* ── 体检行三段（单元一）：k/v 结构，数字等宽 ── */
.vc-cw[data-season="spring"] .vc-cw-card-cross {
  gap: var(--wb-sp-2, 8px);
  flex-wrap: wrap;
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg {
  display: inline-flex;
  align-items: baseline;
  gap: var(--wb-sp-1, 4px);
  padding: 1px 8px;
  border: none;
  border-radius: var(--wb-r-chip, 6px);
  background: transparent;
  font-size: var(--wb-fs-10, 10px);
  line-height: var(--wb-lh-tight, 1.35);
  cursor: pointer;
  box-shadow: none;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg .k {
  color: var(--hb-wb-ink3);
  flex: none;
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg .v {
  font-family: var(--hb-wb-mono);
  font-variant-numeric: tabular-nums;
  color: var(--hb-wb-ink2);
  overflow: hidden;
  text-overflow: ellipsis;
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg[data-seg="changes"] .v { color: var(--hb-wb-accent); }
.vc-cw[data-season="spring"] .vc-cw-cross-seg[data-seg="changes"] .v.is-del { color: var(--hb-wb-sakura); }
.vc-cw[data-season="spring"] .vc-cw-cross-seg[data-seg="excerpt"] .v { color: var(--hb-wb-ink2); }
.vc-cw[data-season="spring"] .vc-cw-cross-seg[data-seg="struct"] .v.is-warn { color: var(--hb-wb-sakura); }
.vc-cw[data-season="spring"] .vc-cw-cross-seg:hover {
  background: color-mix(in srgb, var(--hb-wb-accent) 10%, transparent);
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg:hover .v,
.vc-cw[data-season="spring"] .vc-cw-cross-seg:hover .k {
  color: var(--hb-wb-ink);
}
.vc-cw[data-season="spring"] .vc-cw-cross-seg:focus-visible {
  outline: 2px solid var(--hb-wb-accent);
  outline-offset: 1px;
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
  background: var(--hb-wb-accent-light);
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

/* ── 卡片节奏：间距收到 8px 主步长；摘要不强行撑 4.2em 高，短摘要不留空缝 ── */
.vc-cw[data-season="spring"] .vc-cw-card {
  gap: var(--wb-sp-2, 8px);
}
.vc-cw[data-season="spring"] .vc-cw-card-excerpt {
  min-height: 0;
}

/* ── 导航选中态：浅春绿底 + 左侧 3px 主色条 + 主色字，当前范围一眼可辨 ── */
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-active,
.vc-cw[data-season="spring"] .vc-cw-nav-row.is-nest.is-active > .vc-cw-nav-main {
  background: var(--hb-wb-accent-light);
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
  background: var(--hb-wb-accent-light);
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

/** 页首烟雨远山：三层青灰绿渐层（远→近 fill .10/.14/.18），aria-hidden + pointer-events:none。 */
export function buildMountainSvg(): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = "vc-cw-hero-mtn";
	wrap.setAttribute("aria-hidden", "true");
	const NS = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 600 120");
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("width", "100%");
	svg.setAttribute("height", "100%");
	const layers: Array<[string, string]> = [
		["M0 120 L0 78 Q90 30 170 62 T340 58 T520 70 L600 60 L600 120 Z", "#B8C9B4"],
		["M0 120 L0 92 Q120 52 230 78 T440 72 L600 88 L600 120 Z", "#8FAE96"],
		["M0 120 L0 104 Q140 76 300 96 T600 98 L600 120 Z", "#6F9A7A"],
	];
	layers.forEach(([d, fill], i) => {
		const p = document.createElementNS(NS, "path");
		p.setAttribute("d", d);
		p.setAttribute("fill", fill);
		p.setAttribute("opacity", String(0.15 + i * 0.05));
		svg.appendChild(p);
	});
	wrap.appendChild(svg);
	return wrap;
}
