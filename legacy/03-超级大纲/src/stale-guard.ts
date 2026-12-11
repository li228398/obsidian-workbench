/**
 * 写入前陈旧性校验（B2，v2026.11.03）
 *
 * ## 要解决的问题
 *
 * 插件里有几条路径是「**先采集基线 → 用户在弹窗里操作（可能停留很久）→ 再按行号写回**」：
 * 合并（merge-exporter）、标题规范化（heading/author-normalize-modal）等。
 * 基线里的行号是**采集那一刻**的行号，等真要写回时：
 *
 * - 用户自己改了笔记（插了几行、删了一段）
 * - Obsidian Sync / 手机端同步下来一次改动
 * - 另一个插件改写了同一篇
 *
 * 行号就漂了。此时按旧行号 `splice`/`replace` → **切掉的是与该操作无关的正文**，
 * 而且这种破坏**不进 Obsidian 撤销栈**，用户很难察觉。
 *
 * ## 两种守卫，各司其职
 *
 * - **内容指纹**（`fingerprintOf`）：文件级强保证，用于「整文件都不能变」的路径
 *   （合并要跨多个源文件保持一致 → 任一文件变了就整单中止）。
 * - **行内容复核**（`heading-normalize.ts` 的 `headingLineMatches`）：行级精准校验，
 *   用于「只改某一行标题」的路径 —— 那一行还在、且还是那个标题，才允许改。
 *
 * 两者都是**纯函数、零额外 IO**（指纹直接由已经读进内存的内容算出）。
 */

/**
 * 内容指纹：FNV-1a 32 位散列 × 2（不同 seed）拼成 64 位十六进制。
 *
 * 不用 crypto.subtle（异步、移动端还要 polyfill），也不用完整 SHA（1735 篇 × 每次合并
 * 都算一遍不划算）。双 seed + 内容长度参与，碰撞概率在本插件的使用场景（判断"是不是同一份
 * 内容"）下足够低；即便碰撞，误判方向是"认为没变" → 退化成修复前的行为，不会造成新破坏。
 */
export function fingerprintOf(content: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < content.length; i++) {
        const c = content.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return (
        content.length.toString(16).padStart(8, "0") +
        (h1 >>> 0).toString(16).padStart(8, "0") +
        (h2 >>> 0).toString(16).padStart(8, "0")
    );
}

/**
 * 两个指纹是否一致。
 *
 * @param baseline 采集基线时算出的指纹（`fingerprintOf(基线内容)`）
 * @param currentFingerprint **当前内容**算出的指纹（`fingerprintOf(当前内容)`）
 *
 * null/undefined/空串视为"没有基线" → 判定为**已变化**（宁可漏改不可错改）。
 * ⚠️ 第二个参数是「指纹」不是「内容」—— 传错会静默判为不一致（方向安全，但会误中止）。
 */
export function fingerprintMatches(
    baseline: string | undefined,
    currentFingerprint: string
): boolean {
    if (!baseline) return false;
    return baseline === currentFingerprint;
}
