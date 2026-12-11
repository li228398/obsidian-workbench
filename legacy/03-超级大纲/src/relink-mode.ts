/**
 * 「标题改名后同步全库链接」的三档开关（2026-12-07）。
 *
 * 旧实现是布尔 `relinkAskOnHeadingRename`：弹窗第三个按钮「以后都不问」把它置 false，
 * 而监听逻辑遇到 false 直接 return —— 用户以为是"以后你自己改，别问我"，
 * 实际是"以后断了也别管"。这里把它拆成 ask / auto / off 三档，语义与文案对齐。
 */
export type RelinkMode = "ask" | "auto" | "off";

/** 读设置。新字段优先；只有旧布尔字段时：false → off（当年就是这个效果），其余 → ask。 */
export function resolveRelinkMode(
    settings: { relinkOnHeadingRename?: unknown; relinkAskOnHeadingRename?: unknown } | null | undefined
): RelinkMode {
    const v = settings?.relinkOnHeadingRename;
    if (v === "ask" || v === "auto" || v === "off") return v;
    if (settings?.relinkAskOnHeadingRename === false) return "off";
    return "ask";
}
