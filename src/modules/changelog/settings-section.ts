// M3-83 · 01（仓库变动）的设置区：接进统一设置框架 `core/settings`。
//
// 为什么单开一个文件而不是塞进 index.ts：index.ts 已经 700 行、还牵着 22 个视图类的 import，
// 单测只要想验设置区，就会被迫把整个 01 视图树拖进进程。这里只依赖
// `core/settings/types` / `core/modules/contract` / `ports/01/settings`（纯类型）与
// `ports/01/core/auto-number`（一个默认值常量），单测可以单独加载。
//
// **不搬旧设置页**：legacy `src/settings.ts` 是 255KB / 6,034 行 / 232 个 Setting，
// 绝大多数是旧插件自己的视图开关与装饰参数；合一里视图归视图注册表管，搬过来等于把旧壳重长一遍
// （`ports/01/settings.ts` 文件头那句"绝不搬进来"就是这条纪律，`ports.test.ts` 还有 40KB 红线）。
// 本区只收"不配就跑不起来"的几项。

import { MODULE_ORDER, type ModuleContext } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import type { AutoOrganizeSettings } from "./ports/01/settings.ts";
import { DEFAULT_NUMBERING_CONFIG } from "./ports/01/core/auto-number.ts";
import type { LegacyChangelogHost } from "./host/types.ts";

/**
 * 01 的设置区：编号五项 + 整理台一项。
 *
 * 每一项都对应一个**真实读取点**，不是摆设（不放假设置项是本项目红线）：
 *   · numbering-roots               → `resolveNumberingRoot`（M3-81 起只能自动发现，这里补手配入口）
 *   · numbering-renumber-on-move    → `planCascadeNumbering` / 整理后重算
 *   · numbering-renumber-on-manual-move → vault rename 监听侧的重算开关
 *   · numbering-max-segment         → `parseNumberedName` 的段值上限（防「2024 年度总结」被当编号）
 *   · numbering-separator           → `createNumberedChild` 拼名
 *   · organize-max-moves            → 整理台单次移动上限
 *
 * 分类规则（`ClassifyRule` 带 `match` 联合类型）与摘录分流档案装不进 8 种标量控件，
 * 仍在各自模态里编辑，desc 已如实写明，不在设置页造一个"点不动的入口"。
 */
export const CHANGELOG_SETTINGS_SECTION: SettingsSection = {
  id: "changelog",
  title: "仓库变动（01）",
  desc: "编号与整理的关键配置。分类规则、摘录分流档案仍在各自模态里编辑（整理台 / 摘录自动分流），这里只放不配就跑不起来的几项。",
  order: MODULE_ORDER.changelog,
  items: [
    {
      key: "numbering-roots",
      label: "编号根",
      kind: "textarea",
      group: "编号",
      desc: "每行一个文件夹路径（相对库根）。留空时按库根下「以数字开头的顶层文件夹」自动发现。",
      placeholder: "01 工作区\n02 资料库",
      default: "",
    },
    {
      key: "numbering-renumber-on-move",
      label: "整理后按新父目录重算编号",
      kind: "toggle",
      group: "编号",
      desc: "只作用于已编号项。关掉后，自动分类移动过的文件保留原编号。",
      default: true,
    },
    {
      key: "numbering-renumber-on-manual-move",
      label: "手动拖拽后重算编号",
      kind: "toggle",
      group: "编号",
      desc: "默认关。手动移动已编号文件时自动改名容易误伤，确认需要再打开。",
      default: false,
    },
    {
      key: "numbering-max-segment",
      label: "单段编号上限",
      kind: "number",
      group: "编号",
      desc: "超过该值不视为编号，避免「2024 年度总结」被当成编号 2024。",
      default: 99,
      min: 9,
      max: 9999,
      step: 1,
    },
    {
      key: "numbering-separator",
      label: "编号与标题的分隔符",
      kind: "text",
      group: "编号",
      desc: "仅「分配编号」时使用；重算时沿用文件原有分隔符。留空即无空格。",
      placeholder: "留空 = 无空格",
      default: "",
    },
    {
      key: "organize-max-moves",
      label: "单次整理最多移动",
      kind: "number",
      group: "整理台",
      desc: "一次动作的移动上限，超出会先停下让你确认，防止误操作扫全库。",
      default: 200,
      min: 10,
      max: 2000,
      step: 10,
    },
  ],
};

/** 把 textarea 里的多行路径切成去空、去重、去首尾斜杠的数组 */
export function parseRoots(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const p = line.trim().replace(/^\/+|\/+$/g, "");
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/**
 * 设置区 → 宿主内存的**单向直读**（M3-83 的核心，别改成"保存时同步"）。
 *
 * 为什么用 getter 而不是监听变更回调：设置页写完 `SettingsStore` 就到头了，
 * 模块内存里的 `settings.autoOrganize` 不会自己更新 —— 用户改完编号根立刻点「分配编号」，
 * 读到的还是旧根，属于"设置改了不生效"那类血案（M3-55 划线样式就是这么丢的）。
 * 用 getter 把"读的那一刻"作为唯一时点，链路上不存在第二份要同步的副本。
 *
 * 写回仍走 `saveSettings`：`STATE_FIELDS.autoOrganize` 在表里，整表覆盖时读到的就是现算结果，
 * 桶与设置区天然一致，不会出现"重启后编号根变回空"。
 */
export function bindSettingsProjection(host: LegacyChangelogHost, ctx: ModuleContext): void {
  // 装配期一定写过（M3-81 起 `autoOrganize` 在 STATE_FIELDS 里），这里的兜底只为类型收口
  let base: AutoOrganizeSettings = host.settings.autoOrganize ?? {
    rules: [],
    numbering: { ...DEFAULT_NUMBERING_CONFIG },
    maxMoves: 200,
  };
  Object.defineProperty(host.settings, "autoOrganize", {
    configurable: true,
    enumerable: true,
    get(): AutoOrganizeSettings {
      const numbering = { ...base.numbering };
      const roots = parseRoots(ctx.settings.get<string>("numbering-roots"));
      // 留空 = 把决定权交回 core 的 `resolveNumberingRoot`（它会自动发现数字开头的顶层文件夹）
      numbering.roots = roots.length ? roots : base.numbering.roots;
      numbering.renumberOnMove = ctx.settings.get<boolean>("numbering-renumber-on-move");
      numbering.renumberOnManualMove = ctx.settings.get<boolean>("numbering-renumber-on-manual-move");
      numbering.maxSegment = ctx.settings.get<number>("numbering-max-segment");
      numbering.separator = ctx.settings.get<string>("numbering-separator");
      return { ...base, numbering, maxMoves: ctx.settings.get<number>("organize-max-moves") };
    },
    /** 搬迁件里唯一会写整份的是 `capture-rules-modal`（换对象，不是改字段），setter 接住即可 */
    set(value: AutoOrganizeSettings) {
      base = value;
    },
  });
}
