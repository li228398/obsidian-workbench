// M3-88 · 02（知识花园）的设置区：把「镜像 / 离线包」这两个**已经在写盘链上、却没有任何入口**的开关接出来。
//
// 为什么这一批必须带设置区：本轮排查发现 `mirrorExportEnabled` 只在 `ports/02/types.ts:342` 里作为
// 可选字段存在，`DEFAULT_SETTINGS` 没有它、02 旧设置面板也没搬 —— 新装库里这个值是 undefined，
// 于是 `mirrorExport.ts` 的开关判断恒 false，`.hb-mirror/` **永远不写**。外部高亮块 App 吃的就是
// 这个镜像目录，表现为"App 里一直是旧数据"。开关本身在旧插件里就是 **opt-in**（默认关），
// 所以这里照旧默认 false，只是把入口补回来。
//
// 单一信源：这两个键的**权威值在内核设置桶**（`modules.knowledge.<key>`）；
// `host.settings` 里的同名字段是 onload 时投影过去、变更时再投影一次的**读时副本**
// （02 的搬迁件只认 `plugin.settings.xxx`，不改它们的代码）。
// 落地动作（写一次镜像 / 弹提示）在 `knowledge/index.ts` 的 `onSettingsChanged` 里，本文件只声明界面。

import { MODULE_ORDER } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";

export const KNOWLEDGE_SETTINGS_SECTION: SettingsSection = {
  id: "knowledge",
  title: "知识花园（02）",
  desc: "高亮块的两个对外通道。两个开关都对应真实写盘动作，关掉不影响块数据本身。",
  order: MODULE_ORDER.knowledge,
  items: [
    {
      key: "mirror-export",
      label: "外部只读镜像（.hb-mirror）",
      kind: "toggle",
      group: "对外通道",
      // 文案照 legacy `settings/SettingTab.tsx:660-661`，只把长句断成两句
      desc:
        "把高亮块的标题 / 标签 / 主题 / 位置 / 时间投影到库根 .hb-mirror\\，供手机端或外部工具读取。" +
        "镜像只读、不含笔记原文与批注；内容没变不重写，改动只重写受影响的分片。打开后立即写一次。",
      default: false,
    },
    {
      key: "snapshot-offline-auto-export",
      label: "离线包自动导出",
      kind: "toggle",
      group: "对外通道",
      desc:
        "启动 30 秒后导出一份；之后每次编辑，等 10 分钟没有新改动再导一次。" +
        "关掉后只能用命令手动导出（离线包命令仍在）。",
      default: true,
    },
  ],
};
