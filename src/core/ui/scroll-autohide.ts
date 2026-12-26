// 视图切换条自动显隐的纯判断（2026-12-26 豆包工作）
// 口径：靠近顶部或向上滚动时显示；向下滚动时收起（隐藏）。
// 与 02 ShellHeader 的滚动隐藏方向一致，这里抽成纯函数便于单测。

export type BarVisState = "shown" | "hidden";

export interface AutoHideOptions {
  /** 距顶多少 px 以内始终显示（避免刚进页面轻微滚动就闪没） */
  readonly topReveal?: number;
  /** 小于该位移的滚动抖动忽略（触控板/惯性回弹） */
  readonly minDelta?: number;
}

export interface AutoHideStep {
  readonly state: BarVisState;
  readonly lastY: number;
}

export function stepAutoHide(
  prevState: BarVisState,
  lastY: number,
  y: number,
  options: AutoHideOptions = {},
): AutoHideStep {
  const topReveal = options.topReveal ?? 24;
  const minDelta = options.minDelta ?? 2;
  const nextY = Number.isFinite(y) ? Math.max(0, y) : 0;
  const prevY = Number.isFinite(lastY) ? Math.max(0, lastY) : 0;

  if (nextY <= topReveal) return { state: "shown", lastY: nextY };

  const delta = nextY - prevY;
  if (Math.abs(delta) < minDelta) return { state: prevState, lastY: nextY };
  return { state: delta > 0 ? "hidden" : "shown", lastY: nextY };
}