// 字体层 P0（批一打磨 · 四季视觉方向 v2.1「字体层 P0」节）：插件自带子集字体。
// 子集来源：源码全部 UI 汉字（2165 字）+ ASCII + 常用标点；三文件合计 ~1.08MB（预算 ≤2MB）。
// 用法纪律（文档）：衬线只上报头/标题；等宽只上统计数字/行号/日期；正文永远黑体。
// 失败无感知降级：任何异常都不拦启动，字体栈尾部挂系统回退（tokens 见 nav.css --wb-f-*）。
import type { App, PluginManifest } from "obsidian";

const FONTS_STYLE_ID = "workbench-bundled-fonts";

function fontCss(app: App, manifest: PluginManifest): string | null {
  try {
    const adapter = app.vault.adapter as unknown as {
      getResourcePath?: (p: string) => string;
    };
    if (!adapter?.getResourcePath || !manifest.dir) return null;
    const res = (file: string) => adapter.getResourcePath!(`${manifest.dir}/fonts/${file}`);
    return [
      `@font-face{font-family:"WB Serif SC";src:url("${res("wb-serif-sc-400.woff2")}") format("woff2");font-weight:400;font-display:swap;}`,
      `@font-face{font-family:"WB Serif SC";src:url("${res("wb-serif-sc-600.woff2")}") format("woff2");font-weight:600;font-display:swap;}`,
      `@font-face{font-family:"WB Mono";src:url("${res("wb-mono-400.woff2")}") format("woff2");font-weight:400;font-display:swap;}`,
    ].join("\n");
  } catch {
    return null;
  }
}

/** 注入字体 @font-face（幂等，重复调用先摘旧节点）；返回注入的节点供注册卸载清理。 */
export function injectBundledFonts(app: App, manifest: PluginManifest): HTMLStyleElement | null {
  const css = fontCss(app, manifest);
  if (!css) return null;
  document.getElementById(FONTS_STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = FONTS_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
  return style;
}
