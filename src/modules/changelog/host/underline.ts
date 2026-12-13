// 正文划线样式（M3-55）：把三个设置档位打到 `body` 上，CSS 据此切档。
//
// 照 legacy `main.ts:2601 applyUnderlineStyle()` 逐句搬：类开关 + 两个 CSS 变量。
// 为什么放在 host 而不是某个视图：作用面是**整个正文**（阅读模式、实时预览里的 `<u>`），
// 「文档标记」视图只是顺带吃同一套档位（`.vc-ul-text` 的字号与默认行数），
// 在视图里另写一份就变成"两处口径"。
//
// 一个如实降级：legacy 还写了 `--vc-ul-clamp: <rows>`，但**全仓 CSS 无人消费**这个变量
// （行数档位走的是 `body.vc-ul-rows-N .vc-ul-text` 选择器）。死变量不抄，免得以后被误当口径。

import { normalizeUnderlineSettings, type UnderlineSettings } from "../ports/01/settings.ts";

/** 三档字号的像素值（旧 `main.ts:2606` 的 fontMap，逐字抄） */
const FONT_PX: Readonly<Record<string, string>> = {
  small: "12px",
  normal: "13px",
  large: "15px",
};

/**
 * 把设置写成 `body` 类与变量。幂等，可反复调用（设置变更后再调一次即可切档）。
 * 无 DOM 环境（node 单测、冒烟的前半段）直接返回 —— 与其它 host 件的保护口径一致。
 */
export function applyUnderlineStyle(raw: UnderlineSettings | undefined): void {
  if (typeof document === "undefined" || !document.body) return;
  const s = normalizeUnderlineSettings(raw);
  const body = document.body;

  for (const style of ["line", "dashed", "marker"] as const) {
    body.classList.toggle(`vc-ul-style-${style}`, s.underlineStyle === style);
  }
  body.style.setProperty("--vc-ul-font", FONT_PX[s.underlineFontSize] ?? FONT_PX.normal!);

  for (const rows of [2, 3, 5] as const) {
    body.classList.toggle(`vc-ul-rows-${rows}`, s.underlineClampRows === rows);
  }
}
