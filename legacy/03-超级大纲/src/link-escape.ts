/**
 * wikilink 锚点转义（全局唯一口径，2026-12-07）。
 *
 * `|` 在 `[[笔记#标题|别名]]` 里是**别名分隔符**：标题「刘红芹 | 城市层级」原样写进去，
 * Obsidian 会把后半截当显示文本，锚点只剩「刘红芹」→ 链接必然断。
 * 正确写法是 `\|`（Obsidian 认可的字面竖线）。
 *
 * 历史包袱：收藏备份曾用全角 `｜` 顶替，看起来"链接完整"，但 Obsidian 按标题原文解析，
 * 目标标题并不存在 → 点不动；而插件体检把全/半角当等价，于是这类断链**永远不报**。
 * 现在统一走 \`|\`，解析侧兼容历史全角备份。
 */

/** 标题 → 可安全放进 `[[…]]` 锚点的文本（`|` → `\|`） */
export function escapeHeadingAnchorForWikilink(text: string): string {
    return String(text ?? "").replace(/\|/g, "\\|");
}

/** `[[…]]` 锚点文本 → 原标题（兼容历史全角 `｜` 备份） */
export function unescapeHeadingAnchorFromWikilink(text: string): string {
    return String(text ?? "").replace(/\\\|/g, "|").replace(/｜/g, "|");
}
