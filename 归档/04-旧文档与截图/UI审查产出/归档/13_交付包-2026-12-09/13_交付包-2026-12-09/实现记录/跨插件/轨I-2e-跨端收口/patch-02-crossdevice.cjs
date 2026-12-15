/**
 * I-2e 02 跨端收口（修正版）
 *  1) 触屏热区 pointer:coarse 最小 45px（用户口径，≥44 满足 HIG）
 *  2) :focus-visible 兜底：只作用于 hb-* 前缀可点件
 *  3) 过渡钳位 120–160ms：**只钳反馈类属性**（all/background/color/border/box-shadow/opacity/filter），
 *     进度条（width/height）与描边动画（stroke-dashoffset）保留原时长——那是「进度」不是「反馈」
 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const FEEDBACK = /^(all|background|background-color|color|border|border-color|box-shadow|opacity|filter|transform)$/i;
let durHits = 0;
const durLog = new Map();
css = css.replace(/((?:^|[;{])\s*transition\s*:\s*)([^;{}]+)(;)/g, (whole, a, value, c) => {
	if (value.includes("var(--transition")) return whole;
	// 拆分多段：prop dur ease, prop dur ease
	const parts = value.split(",").map((p) => p.trim());
	let changed = false;
	const nextParts = parts.map((p) => {
		const m = p.match(/^([a-z-]+)\s+([0-9.]+)(m?s)\b(.*)$/i);
		if (!m) return p;
		const [, prop, num, unit, tail] = m;
		if (!FEEDBACK.test(prop)) return p; // 进度类不动
		let ms = unit === "ms" ? parseFloat(num) : parseFloat(num) * 1000;
		if (ms >= 120 && ms <= 160) return p;
		const target = ms < 120 ? 120 : 160;
		changed = true;
		durLog.set(`${num}${unit}`, `${target}ms`);
		return `${prop} ${target}ms${tail}`;
	});
	if (!changed) return whole;
	durHits++;
	return `${a}${nextParts.join(", ")}${c}`;
});

const block = `
/* ── 跨端收口（I-2e）────────────────────────────────────────
   1) 触屏热区：pointer:coarse 下常用可点件最小 45×45。
      为什么 45 不是 44：44 是 Apple HIG 的下限，取 45 仍在标准之上，且避开 44；
      再低（如 42）就掉到 HIG / WCAG 2.5.5 的 44 之下，不做。
      只在 coarse 生效，桌面密集布局一个像素不动。
   2) 键盘焦点环：hb-* 前缀的可点件若自己没写 :focus-visible，统一 2px accent + 2px offset（WCAG 2.4.7）。 */
@media (pointer: coarse) {
  .hb-btn-action,
  .hb-fruit-action-btn,
  .hb-ta-nav-btn,
  .hb-starmap-tl-btn,
  .hb-starmap-panel-close,
  .hb-starmap-side-close,
  .hb-lighthouse-explainBtn,
  .hb-sort-btn,
  .hb-batch-toggle,
  .hb-today-queue-btn,
  .hb-recycle-btn,
  .hb-recycle-seg-btn,
  .hb-easy-day-btn,
  .hb-reply-chip-x,
  .hb-tq-icon,
  .hb-mine-iconbtn,
  .hb-mine-groupIcon,
  .hb-settings-tab {
    min-width: 45px;
    min-height: 45px;
  }
  .hb-inbox-section__head--btn,
  .hb-eco-topbar-btn,
  .hb-memory-section-btn,
  .hb-gt-range-btn,
  .hb-ta-mini-btn {
    min-height: 45px;
  }
}

[class^="hb-"]:is(button, [role="button"], a[href], input, select, textarea, summary):focus-visible,
[class*=" hb-"]:is(button, [role="button"], a[href], input, select, textarea, summary):focus-visible {
  outline: 2px solid var(--interactive-accent);
  outline-offset: 2px;
}
`;

if (!css.includes("跨端收口（I-2e）")) css = css + block;

console.log("过渡钳位", durHits, "处：", [...durLog.entries()].map(([a, b]) => `${a}→${b}`).join("  "));
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
