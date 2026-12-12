// 手写 shim（M2-11）—— 不是搬迁件，不参与字节一致性校验。
//
// 为什么需要它：03 的 `merge-exporter.ts` / `task-view.ts` 都写着
//     import { HeadingDuplicateSettings } from "./settings";
// 但真实用途只有一个 —— 声明 `plugin.settings` 的形状。运行期取设置值全走
// `this.plugin.settings.<键>`，而 `plugin` 在这里是**搬迁桥**，设置值由新内核的
// `modules.outline.*` 提供（见 legacy-bridge.ts）。
//
// 所以这里只放类型，不带旧 settings.ts 的 194KB 默认值 / 迁移 / 序列化。
// 类型故意放开成索引签名：旧设置是按字段直读 + `?? 默认值` 的写法，
// 逐字段抄 90 多个键名等于把旧设置系统复制一遍，与"一处定义"相违。
// 代价：这几个搬迁件里的 `settings.xxx` 不做类型校验 —— 已在文档里记账。

export interface HeadingDuplicateSettings {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}
