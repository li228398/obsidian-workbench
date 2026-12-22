// 通用头部卡（M1 连续滚动样板的第一个消费者）
// 一张卡只回答"这页看什么"：标题 + 一行副信息 + 可选指标 + 右侧动作。
// 与视图切换条分开：切换条管"去哪"，它管"这页的数据与动作"。
// 样式只在 views.css 里用 .wb-hcard 与 data-* 写，组件本身不写内联样式、不造临时色值。
// P1-5（2026-12-22）：补统一「可收起」能力 —— 给 onToggleCollapsed 就渲染右上角折叠按钮，
// 收起态隐藏副标题与指标区（只留标题 + 动作），给下方列表让出高度；没有 settings 的视图
// 可配 headCollapseStore(key) 用 localStorage 记忆。
import { setIcon } from "obsidian";

export interface HeadCardStat {
  label: string;
  value: string;
  /** 语义变体：增 / 删 / 持平。只切 data 变体，颜色由样式层决定。 */
  tone?: "add" | "del" | "neutral";
}

export interface HeadCardSpec {
  title: string;
  subtitle?: string;
  stats?: readonly HeadCardStat[];
  /** 动作容器由调用方填充：按钮的语义与图标属于具体视图，不属于卡。 */
  withActions?: (actions: HTMLElement) => void;
  /** 收起态（受控初值）；只有提供 onToggleCollapsed 才会渲染折叠按钮。 */
  collapsed?: boolean;
  onToggleCollapsed?: (next: boolean) => void;
}

export interface HeadCardHandle {
  root: HTMLElement;
  actions: HTMLElement;
  stats: HTMLElement | null;
  collapseButton: HTMLButtonElement | null;
}

/** 收起态记忆（无 settings 的核心视图用）：按 key 写 localStorage，异常静默。 */
export function headCollapseStore(key: string): { get(): boolean; set(next: boolean): void } {
  const storageKey = `wb:ui:head-collapsed:${key}`;
  return {
    get() {
      try {
        return window.localStorage.getItem(storageKey) === "1";
      } catch {
        return false;
      }
    },
    set(next) {
      try {
        window.localStorage.setItem(storageKey, next ? "1" : "0");
      } catch {
        /* 储值不可用不影响交互 */
      }
    },
  };
}

export function mountHeadCard(parent: HTMLElement, spec: HeadCardSpec): HeadCardHandle {
  const root = parent.createDiv({ cls: "wb-hcard" });
  const head = root.createDiv({ cls: "wb-hcard__head" });
  const main = head.createDiv({ cls: "wb-hcard__main" });
  main.createDiv({ cls: "wb-hcard__title", text: spec.title });
  if (spec.subtitle) main.createDiv({ cls: "wb-hcard__sub", text: spec.subtitle });
  const actions = head.createDiv({ cls: "wb-hcard__acts" });

  let stats: HTMLElement | null = null;
  if (spec.stats?.length) {
    stats = root.createDiv({ cls: "wb-hcard__stats" });
    for (const item of spec.stats) {
      const cell = stats.createDiv({ cls: "wb-hcard__stat" });
      cell.setAttr("data-tone", item.tone ?? "neutral");
      cell.createSpan({ cls: "wb-hcard__stat-value", text: item.value });
      cell.createSpan({ cls: "wb-hcard__stat-label", text: item.label });
    }
  }

  spec.withActions?.(actions);

  let collapseButton: HTMLButtonElement | null = null;
  let collapsed = spec.collapsed === true;
  root.toggleClass("is-collapsed", collapsed);
  const paintCollapse = (): void => {
    root.toggleClass("is-collapsed", collapsed);
    if (!collapseButton) return;
    const label = collapsed ? "展开头部卡片" : "收起头部卡片";
    collapseButton.setAttr("aria-expanded", collapsed ? "false" : "true");
    collapseButton.setAttr("aria-label", label);
    collapseButton.setAttr("title", label);
    setIcon(collapseButton, collapsed ? "chevron-down" : "chevron-up");
  };
  if (spec.onToggleCollapsed) {
    collapseButton = actions.createEl("button", {
      cls: "wb-hcard__collapse",
      attr: { type: "button" },
    });
    collapseButton.addEventListener("click", () => {
      collapsed = !collapsed;
      spec.onToggleCollapsed?.(collapsed);
      paintCollapse();
    });
    paintCollapse();
  }

  return { root, actions, stats, collapseButton };
}
