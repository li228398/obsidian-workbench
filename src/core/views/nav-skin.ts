// 模态页面皮肤（2026-12-14 批一反馈四）
// 「四季 + 日报」第五套风格落地的第一步：先覆盖两个模态页（视图导航 / 功能菜单）。
// 色值全部出自 豆包工作产出/三插件融合/设计/四季视觉方向.md（§二复合配色、§五中性工具层·现代日报）。
// 只换令牌不换结构：皮肤 = 一组 --wb-c-* 局部覆写，挂在 .wb-nav-modal[data-wb-skin] 上，
// nav.css 里所有消费 --wb-c-* 的规则自动跟随。视图层的四季节令牌留待 S 档装修批整体落地。

export type NavSkinId = "spring" | "summer" | "autumn" | "winter" | "daily";

export interface NavSkin {
  readonly id: NavSkinId;
  readonly label: string;
}

export const NAV_SKINS: readonly NavSkin[] = [
  { id: "spring", label: "春" },
  { id: "summer", label: "夏" },
  { id: "autumn", label: "秋" },
  { id: "winter", label: "冬" },
  { id: "daily", label: "日报" },
];

export const NAV_SKIN_DEFAULT: NavSkinId = "spring";

export function normalizeNavSkin(value: unknown): NavSkinId {
  return NAV_SKINS.some((s) => s.id === value) ? (value as NavSkinId) : NAV_SKIN_DEFAULT;
}

export function nextNavSkin(current: unknown): NavSkinId {
  const now = normalizeNavSkin(current);
  const i = NAV_SKINS.findIndex((s) => s.id === now);
  return NAV_SKINS[(i + 1) % NAV_SKINS.length]!.id;
}

/** 暗色主题不套亮纸皮肤（四季纸全是亮色值，硬套会刺眼），回退默认令牌。 */
export function applyNavSkin(modalEl: HTMLElement, skin: unknown): void {
  if (document.body.classList.contains("theme-dark")) return;
  modalEl.setAttribute("data-wb-skin", normalizeNavSkin(skin));
}
