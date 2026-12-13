/**
 * 合一后的"插件身份"兼容层 —— M3-60 配套。
 *
 * 三个 legacy 插件把**彼此**的命令 id 硬编码成 `${对方插件 id}:${命令 id}`：
 *   01 今天的卡片「去复习」→ `obsidian-highlight-blocks:memory-eco-open`
 *   02 体检报告「新建高亮块」→ `obsidian-highlight-blocks:highlight-blocks-add`
 *
 * 合一后插件 id 变成 `obsidian-workbench`，真实注册出来的 id 是
 * `obsidian-workbench:memory-eco-open`。于是这些跳转在 `executeCommandById` 里
 * 直接返回 false —— **点了没反应、也不报错**，比"菜单里没有这一项"更难发现。
 *
 * 本层只做一件事：命中 legacy 前缀时把前缀换成当前插件 id，再交回原函数。
 * 不改命令本身、不伪造"旧插件已安装"的判断（那是另一批，见 docs/81 §4）。
 */

/** 三个 legacy 插件 id（搬运来源，不是运行期依赖） */
export const LEGACY_PLUGIN_IDS = [
  "obsidian-highlight-blocks",
  "obsidian-super-outline",
  "obsidian-better-repo",
] as const;

export type Dispose = () => void;

export interface CommandBridgeHost {
  /** Obsidian 的 `app.commands`；这里只要它上面有 `executeCommandById`，故不写死具体类 */
  commands?: unknown;
}

type CommandRunner = (id: string) => boolean;

/** 把 `legacyId:cmd` 换成 `selfId:cmd`；其余形态（裸 id、未知前缀、已是本插件）原样返回 */
export function rewriteLegacyCommandId(id: string, selfId: string): string {
  if (typeof id !== "string") return id;
  const at = id.indexOf(":");
  if (at <= 0) return id;
  const prefix = id.slice(0, at);
  if (prefix === selfId) return id;
  if (!(LEGACY_PLUGIN_IDS as readonly string[]).includes(prefix)) return id;
  return `${selfId}${id.slice(at)}`;
}

/**
 * 装上命令前缀桥。返回卸载函数（幂等；原函数已被别人再包一层时不动手）。
 * 同一插件 id 重复装（热重载）直接复用，不会层层套娃。
 */
export function installLegacyCommandBridge(app: unknown, selfId: string): Dispose {
  const host = app as CommandBridgeHost | undefined;
  const commands = host?.commands as { executeCommandById?: CommandRunner } | undefined;
  const original = commands?.executeCommandById;
  if (!commands || typeof original !== "function") return () => {};

  const marked = original as unknown as { __wbLegacyBridgeSelfId?: string };
  if (marked.__wbLegacyBridgeSelfId === selfId) return () => {};

  const bridged = function (this: unknown, id: string): boolean {
    return original.call(this, typeof id === "string" ? rewriteLegacyCommandId(id, selfId) : id);
  };
  (bridged as unknown as { __wbLegacyBridgeSelfId?: string }).__wbLegacyBridgeSelfId = selfId;
  commands.executeCommandById = bridged as unknown as CommandRunner;

  return () => {
    if (commands.executeCommandById === (bridged as unknown as CommandRunner)) {
      commands.executeCommandById = original;
    }
  };
}
