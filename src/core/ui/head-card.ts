// 通用头部卡（M1 连续滚动样板的第一个消费者）
// 一张卡只回答"这页看什么"：标题 + 一行副信息 + 可选指标 + 右侧动作。
// 与视图切换条分开：切换条管"去哪"，它管"这页的数据与动作"。
// 样式只在 views.css 里用 .wb-hcard 与 data-* 写，组件本身不写内联样式、不造临时色值。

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
}

export interface HeadCardHandle {
  root: HTMLElement;
  actions: HTMLElement;
  stats: HTMLElement | null;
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
  return { root, actions, stats };
}
