// 豆包工作 · 五季主题辅助：按月份给视图根节点挂 data-season 属性
// 令牌真源在 tokens.css（scripts/generate-tokens.mjs 生成），组件只消费 --wb-c-*。

export type SeasonKey = "spring" | "summer" | "autumn" | "winter";

/** 1-2、12 月为冬；3-5 春；6-8 夏；9-11 秋。非法月份回退到 winter。 */
export function seasonOfMonth(month: number): SeasonKey {
  if (!Number.isFinite(month) || month < 1 || month > 12) return "winter";
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

export function seasonOfDate(date: Date = new Date()): SeasonKey {
  return seasonOfMonth(date.getMonth() + 1);
}

/** 给任意视图根挂上季节属性，返回挂上的 key（便于调试/测试）。 */
export function markSeason(root: HTMLElement, date: Date = new Date()): SeasonKey {
  const key = seasonOfDate(date);
  root.dataset.season = key;
  return key;
}