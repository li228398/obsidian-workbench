// 数值展示格式化纯函数：统一各视图的「字数」压缩口径，
// 避免同一个数字在书卡、读书日历等不同视图出现不同写法（口径不一致）。

// 字数显示统一收敛到 core/util/word-count.ts 的 fmtWordCount（唯一实现）；
// 这里保留旧导出名，旧视图调用面不用大面积改 import。
export { fmtWordCount as formatWordCount } from "../../../../../core/util/word-count";
