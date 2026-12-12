/**
 * 索引缓存「单标题条数上限」相关常量与归一化（v2026.11.03 新增）。
 *
 * 为什么要抽成独立模块：这个上限同时被三处消费 ——
 *   ① settings.ts（设置项 + 默认值 + 归一化）
 *   ② heading-index.ts（写进 settingsFingerprint，改了要重建缓存）
 *   ③ cache-manager.ts（写盘时裁剪 + 留痕）
 * 放在 settings.ts 里会让 heading-index.ts / cache-manager.ts 反向依赖 settings.ts
 * （settings.ts 已经 import 了 floating-toc / task-manager，再加依赖容易出循环引用），
 * 故单独成文件，三处都从这里取，**单一真源**。
 */

/** 默认上限：2000 条/标题。
 *  旧实现硬编码 50 → 真实库实测「摘要」出现 768 次，缓存只剩 50 条，
 *  重启后重复浏览器只显示 50 处，**漏报 718 处**且用户毫无察觉（误以为"已经查干净"）。
 *  2000 足以覆盖绝大多数真实仓库（1000 篇笔记量级），同时仍能给缓存体积封顶。 */
export const DEFAULT_MAX_ENTRIES_PER_TITLE = 2000;

/** 下限：50 —— 再小就等于回到旧版的"漏报"状态，不允许。 */
export const MIN_MAX_ENTRIES_PER_TITLE = 50;

/** 上限：20000 —— 再大缓存体积失控（单标题 2 万条 × 约 150~350 字节 ≈ 数 MB）。 */
export const MAX_MAX_ENTRIES_PER_TITLE = 20000;

/** 把任意值归一化到合法区间；非法值（NaN / null / 空串 / 越界）回落到默认值。
 *
 *  ⚠️ 注意：`null` / `""` / `false` 必须回落到**默认值**，不能被当成 0 再夹到下限 50 ——
 *  那会让"设置项缺失"变成"上限 50"，正好落回旧版漏报的状态。
 */
export function normalizeMaxEntriesPerTitle(raw: unknown): number {
    let n: number;
    if (typeof raw === "number") {
        n = raw;
    } else if (typeof raw === "string") {
        const s = raw.trim();
        if (!s) return DEFAULT_MAX_ENTRIES_PER_TITLE;
        n = Number(s);
    } else {
        // null / undefined / boolean / 对象 → 视为"没有这个设置"
        return DEFAULT_MAX_ENTRIES_PER_TITLE;
    }
    if (!Number.isFinite(n)) return DEFAULT_MAX_ENTRIES_PER_TITLE;
    const rounded = Math.round(n);
    if (rounded < MIN_MAX_ENTRIES_PER_TITLE) return MIN_MAX_ENTRIES_PER_TITLE;
    if (rounded > MAX_MAX_ENTRIES_PER_TITLE) return MAX_MAX_ENTRIES_PER_TITLE;
    return rounded;
}
