/**
 * 字数口径：薄壳指路（2026-12-15 字数口径统一）。
 *
 * 三插件时代本文件是「原样复制三处」的共享件；合一后实现收编进
 * `src/core/util/word-count.ts`（唯一实现），本文件只剩兼容导出，
 * 调用点（utils/helpers、calloutWordCount、WritingDeskView 等）一行都不用改。
 * 等值机检见 `src/tests/word-count-unity.test.ts`。
 */
export {
	countChineseChars,
	countEnglishWords,
	countWords,
	countTextWords,
	formatWordCount,
} from "../../../../../core/util/word-count.ts";
