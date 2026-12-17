// 五季背景素材注入器（2026-12-17 · 与 font-loader.ts 同构）
// 素材放在插件目录 assets/ 下，URL 只能经 adapter.getResourcePath() 取（换机换库不失效）。
// 注入后写到 :root 的 CSS 变量（--wb-season-art-<季> 横版 / -portrait 竖版），
// 样式侧用 var(--wb-season-art-<季>, none) 消费；注入失败时变量不存在 → none → 只剩中性纸面。
import type { App, PluginManifest } from "obsidian";

const ART_STYLE_ID = "workbench-season-art";

/** 五季素材键（与 tokens 的 data-season 一一对应；daily 中性灰只给模态用，不在此列） */
export const SEASON_ART_KEYS = ["spring", "summer", "changxia", "autumn", "winter"] as const;

function artCss(app: App, manifest: PluginManifest): string | null {
  try {
    const adapter = app.vault.adapter as unknown as {
      getResourcePath?: (p: string) => string;
    };
    if (!adapter?.getResourcePath || !manifest.dir) return null;
    const res = (file: string) => adapter.getResourcePath!(`${manifest.dir}/assets/${file}`);
    const lines: string[] = [];
    for (const k of SEASON_ART_KEYS) {
      lines.push(`  --wb-season-art-${k}: url("${res(`season-${k}.jpg`)}");`);
      lines.push(`  --wb-season-art-${k}-portrait: url("${res(`season-${k}-portrait.jpg`)}");`);
    }
    lines.push(`  --wb-modal-art: url("${res("modal-neutral.jpg")}");`);
    lines.push(`  --wb-modal-art-portrait: url("${res("modal-neutral-portrait.jpg")}");`);
    return `:root {\n${lines.join("\n")}\n}`;
  } catch {
    return null;
  }
}

/** 注入五季背景素材变量（幂等，重复调用先摘旧节点）；返回注入的节点供注册卸载清理。 */
export function injectSeasonArt(app: App, manifest: PluginManifest): HTMLStyleElement | null {
  const css = artCss(app, manifest);
  if (!css) return null;
  document.getElementById(ART_STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = ART_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
  return style;
}