// 手写**类型** shim（M3-1）：01 的视图句尾常带 `import type VaultChangelog from "../main"`，
// 用插件主类的类型来标注构造器参数。搬迁通道不复制 main.ts（132KB 的旧主类 + 它会拖进整棵树），
// 所以这里只声明"那个类型长什么样"：
//
//   · 纯类型，没有任何 import、没有运行期代码 —— 编译后完全消失，绝不会被 pack 进来；
//   · 用索引签名兜住所有成员。逐字段抄真实主类的 100+ 成员等于把旧插件契约复制一遍，
//     与"一处定义"相违；代价是这些 happens 不做成员级类型校验（记账，见 docs/25）。
//
// 注意：视图如果在**运行期**真的碰 `this.plugin.xxx`，那不是类型问题，而是桥的问题 ——
// 通道会把它当新的硬依赖暴露在冒烟对账里，不许用 shim 蒙过去。
export default class VaultChangelog {
  [key: string]: any;
}
