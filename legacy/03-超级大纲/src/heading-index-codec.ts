/**
 * 索引缓存的**纯编解码**（不 import obsidian，可单测）。
 * ------------------------------------------------------------------
 * 背景（2026-10-09 缓存瘦身）：实测测试库缓存 `heading-index-cache.json` **787KB / 2143 条**
 * ≈ **每条 150 字节**，但单条真正携带的信息不足 20 字节。浪费在两处：
 *   ① 8~9 个 JSON 键名（"original"/"normalized"/"coreTitle"/"level"/"contentRange"/"from"/"fp"/"position"）
 *      就占 70+ 字节；
 *   ② `normalized` 与 `coreTitle` 都是**可重建的派生值** ——
 *      `normalized = normalize(original)`（纯函数、与设置无关），`coreTitle` 就是它在 `coreToInfos` 里的 Map key。
 *
 * 本模块把它们压成**定长元组**，只存 original + 数值定位，加载时重建派生字段。
 * 与 `heading-index.ts` 解耦的原因：那边的 `serialize/deserialize` 依赖 obsidian（`this.app`），
 * 无法进测试；把编解码抽成纯函数后即可被 `tests/index.ts` 覆盖往返一致性。
 *
 * 元组下标：`[0]original [1]fp [2]level [3]startLine [4]endLine [5]cStart [6]cEnd [7]fromFlag`
 *   · `cStart/cEnd` 为 `null` 表示无 `contentRange`（frontmatter 来源的标题）；
 *   · `fromFlag`：1 = frontmatter，0 = 正文 `#` 标题（其余一律 undefined，与构建期一致）。
 */
import type { HeadingInfo, SerializedHeadingTuple } from "./types";
import { normalize } from "./utils";

/** 一条 HeadingInfo → 紧凑元组。`fp` 为该标题 filePath 在 stringPool 里的下标。 */
export function encodeHeadingTuple(info: HeadingInfo, fp: number): SerializedHeadingTuple {
    const cr = info.contentRange;
    return [
        info.original,
        fp,
        info.level,
        info.position.startLine,
        info.position.endLine,
        cr ? cr.startLine : null,
        cr ? cr.endLine : null,
        info.from === "frontmatter" ? 1 : 0,
    ];
}

/**
 * 紧凑元组 → HeadingInfo。
 * @param coreTitle 该条目所属分组的 Map key —— 构建期 `addHeadingToMaps` 用的就是 `info.coreTitle`，二者恒等，故不再落盘。
 * @param filePath  由 `stringPool[tuple[1]]` 还原。
 */
export function decodeHeadingTuple(
    tuple: SerializedHeadingTuple,
    coreTitle: string,
    filePath: string,
): HeadingInfo {
    const original = tuple[0];
    const cStart = tuple[5];
    return {
        original,
        normalized: normalize(original),
        coreTitle,
        level: tuple[2],
        filePath,
        position: {
            startLine: tuple[3],
            endLine: tuple[4],
            // 与旧格式一致：startCol/endCol 运行时不用，重建时补 0
            startCol: 0,
            endCol: 0,
        },
        contentRange:
            cStart === null || cStart === undefined
                ? undefined
                : { startLine: cStart, endLine: tuple[6] as number },
        from: tuple[7] ? "frontmatter" : undefined,
    };
}
