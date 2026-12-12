// 跨模块事件（M1-1）
// 只开三类，别的一律不许加：file-changed / outline-changed / highlight-changed。
// 理由：模块之间直连会变成网状依赖，事件是唯一允许的方向；类型收窄在这里，payload 也在这里定。

export type WorkbenchEvent =
  | {
      readonly type: "file-changed";
      readonly path: string;
      readonly kind: "create" | "modify" | "delete" | "rename";
      /**
       * 仅 `kind === "rename"` 有值：改名前的旧路径。
       *
       * 为什么必须带上（M3-51）：编辑器侧有**两份按路径建的索引**（跨文档片段 `fragIndex`、
       * 行内块引用 `BlockRefIndex`），改名后旧路径的条目必须按旧路径摘掉。
       * 不带就只能退化成"全量 ensureBuilt"或留着幽灵条目 —— 前者贵，后者会让角标指向不存在的文件。
       * 可选字段，向后兼容：不关心的订阅者照旧只用 path/kind。
       */
      readonly oldPath?: string;
    }
  | { readonly type: "outline-changed"; readonly path: string }
  | { readonly type: "highlight-changed"; readonly path: string; readonly blockId?: string };

export type WorkbenchEventType = WorkbenchEvent["type"];
export type EventOf<T extends WorkbenchEventType> = Extract<WorkbenchEvent, { type: T }>;
export type Handler<T extends WorkbenchEventType> = (event: EventOf<T>) => void;

export const EVENT_TYPES: readonly WorkbenchEventType[] = ["file-changed", "outline-changed", "highlight-changed"];

export class EventBus {
  private readonly handlers = new Map<WorkbenchEventType, Set<(event: WorkbenchEvent) => void>>();

  /** 返回取消订阅函数：模块卸载时必须调用，否则泄漏 */
  on<T extends WorkbenchEventType>(type: T, handler: Handler<T>): () => void {
    if (!EVENT_TYPES.includes(type)) throw new Error(`未声明的事件类型：${type}`);
    const set = this.handlers.get(type) ?? new Set();
    this.handlers.set(type, set);
    const wrapped = handler as (event: WorkbenchEvent) => void;
    set.add(wrapped);
    return () => {
      set.delete(wrapped);
    };
  }

  emit(event: WorkbenchEvent): void {
    const set = this.handlers.get(event.type);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(event);
      } catch (error) {
        // 单个订阅者报错不能拖垮其它模块
        console.error(`[workbench] 事件处理失败 ${event.type}`, error);
      }
    }
  }

  /** 自检用：当前各事件的订阅数 */
  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const type of EVENT_TYPES) out[type] = this.handlers.get(type)?.size ?? 0;
    return out;
  }

  clear(): void {
    this.handlers.clear();
  }
}
