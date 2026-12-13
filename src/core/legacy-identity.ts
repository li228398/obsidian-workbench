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
 * 本层做两件事，各自都可单独卸载：
 *   1. `installLegacyCommandBridge`（M3-60）：命中 legacy 前缀时换成当前插件 id，再交回原函数；
 *   2. `installLegacyPluginAliases`（M3-61）：让"旧插件装没装"的点查成立（Proxy 点查/枚举分离）。
 * 两者都不改被搬代码本身。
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

/**
 * 装"旧插件已安装"的别名（M3-61）。
 *
 * 01 判断高亮块插件装没装是 `!!app.plugins.plugins['obsidian-highlight-blocks']`，
 * 合一后这个键永远不存在 —— 首页会把"已安装"显示成未安装，卡片全走"去安装"分支。
 *
 * 做法是给 `app.plugins.plugins` / `manifests` 各包一层 Proxy：
 * - **点查**（`plugins[legacyId]`、`in`）返回 facade，于是安装态成立、`plugin.blocks` 读到真数据；
 * - **枚举**（`Object.keys` / `for…in` / 遍历卸载）仍然只看到真实插件 —— 别名不会让 Obsidian
 *   误把同一个实例卸载两次；
 * - 真实装了旧插件时**优先真实插件**，不遮蔽；
 * - facade 由调用方惰性提供，模块还没 onload 时返回 null（此时仍视为未装，不假装成功）。
 */
export interface LegacyAliasOptions {
  /** 惰性取值：02 模块 onload 之后才会有真对象 */
  facade: () => unknown;
  /** `app.plugins.manifests[legacyId]` 返回什么（一般就是本插件 manifest） */
  manifest: unknown;
}

export function installLegacyPluginAliases(
  app: unknown,
  legacyIds: readonly string[],
  options: LegacyAliasOptions,
): Dispose {
  const manager = (app as { plugins?: Record<string, unknown> } | undefined)?.plugins as
    | { plugins?: Record<string, unknown>; manifests?: Record<string, unknown> }
    | undefined;
  if (!manager || typeof manager !== "object") return () => {};

  const ids = legacyIds.filter((id) => typeof id === "string" && id);
  if (!ids.length) return () => {};

  const realPlugins = manager.plugins ?? {};
  const realManifests = manager.manifests ?? {};
  const hit = (key: string | symbol) => typeof key === "string" && ids.includes(key);
  const wrap = (target: Record<string, unknown>, value: () => unknown) => {
    const proxy = new Proxy(target, {
      get(t, key, receiver) {
        if (hit(key) && !Reflect.has(t, key)) return value();
        return Reflect.get(t, key, receiver);
      },
      has(t, key) {
        if (hit(key)) return true;
        return Reflect.has(t, key);
      },
    });
    return proxy;
  };

  const pluginsProxy = wrap(realPlugins, () => options.facade());
  const manifestsProxy = wrap(realManifests, () => options.manifest);
  manager.plugins = pluginsProxy;
  manager.manifests = manifestsProxy;

  return () => {
    if (manager.plugins === pluginsProxy) manager.plugins = realPlugins;
    if (manager.manifests === manifestsProxy) manager.manifests = realManifests;
  };
}
