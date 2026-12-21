// 轻量吞错（core 层专用，无外部依赖，便于 Node 单测直接加载）
export function swallow(_scope: string, _err: unknown): void {
  /* 缓存/索引路径的失败按设计退化为空数据或重建，不向用户抛错 */
}